import { diagnose, InvalidDomainError, normalizeDomain, type Report } from '@eolian/doctor';
import { consume, type RateLimitPolicy, type RateLimitResult } from './rate-limit';
import type { KeyValueStore } from './store';

/**
 * What we expose and cache. The raw observation is dropped: it is large, and keeping
 * only derived findings keeps the public surface (and the cache) minimal. No
 * registrant data is ever collected by the engine in the first place.
 */
export type PublicReport = Omit<Report, 'observation'>;

export interface CachedReport {
  report: PublicReport;
  /** Previous report for the same domain, kept to show what a re-check fixed. */
  previous?: PublicReport;
}

export interface DoctorConfig {
  /** How long a report is served from cache. */
  cacheTtlSeconds: number;
  /** A forced re-check is ignored while the cached report is younger than this. */
  recheckCooldownSeconds: number;
  /** Fresh scans (cache misses and re-checks) per client. */
  scanPolicy: RateLimitPolicy;
}

export const DEFAULT_CONFIG: DoctorConfig = {
  cacheTtlSeconds: 600,
  recheckCooldownSeconds: 20,
  scanPolicy: { scope: 'scan', limit: 12, windowSeconds: 600 },
};

export type DoctorOutcome =
  | {
      ok: true;
      report: PublicReport;
      previous?: PublicReport;
      cached: boolean;
      rate: RateLimitResult | null;
    }
  | { ok: false; error: 'invalid_domain'; message: string }
  | { ok: false; error: 'rate_limited'; message: string; rate: RateLimitResult }
  | { ok: false; error: 'scan_failed'; message: string };

export interface DoctorDeps {
  store: KeyValueStore;
  config?: Partial<DoctorConfig>;
  /** Injected for tests. */
  diagnose?: typeof diagnose;
  /** Usage telemetry for the owner admin panel. Best effort: errors are swallowed. */
  onEvent?: (e: DoctorEvent) => Promise<void>;
  now?: () => number;
}

export interface DoctorEvent {
  outcome: 'scan' | 'cached' | 'rate_limited' | 'invalid' | 'failed';
  /** Public domain that was checked. Absent when the input was not a valid domain. */
  domain?: string;
  grade?: string;
  score?: number;
}

const CACHE_PREFIX = 'doctor:report:v1:';

export function toPublicReport(report: Report): PublicReport {
  const rest: Partial<Report> = { ...report };
  delete rest.observation;
  return rest as PublicReport;
}

/**
 * Single entry point for both the HTTP API and the MCP tools, so caching and rate
 * limiting behave identically everywhere.
 *
 * `fresh` requests a new scan (re-check). It is still served from cache while the
 * cached report is inside the cooldown, which stops hammering the same domain.
 */
export async function runDoctor(
  input: string,
  client: string,
  deps: DoctorDeps,
  options: { fresh?: boolean } = {},
): Promise<DoctorOutcome> {
  const outcome = await runDoctorInner(input, client, deps, options);
  if (deps.onEvent) {
    const event: DoctorEvent = outcome.ok
      ? {
          outcome: outcome.cached ? 'cached' : 'scan',
          domain: outcome.report.domain,
          grade: outcome.report.grade,
          score: outcome.report.score,
        }
      : {
          outcome:
            outcome.error === 'scan_failed'
              ? 'failed'
              : outcome.error === 'rate_limited'
                ? 'rate_limited'
                : 'invalid',
        };
    await deps.onEvent(event).catch(() => undefined);
  }
  return outcome;
}

async function runDoctorInner(
  input: string,
  client: string,
  deps: DoctorDeps,
  options: { fresh?: boolean },
): Promise<DoctorOutcome> {
  const config = { ...DEFAULT_CONFIG, ...deps.config };
  const now = deps.now ?? Date.now;

  let domain: string;
  try {
    domain = normalizeDomain(input);
  } catch (e) {
    if (e instanceof InvalidDomainError) {
      return { ok: false, error: 'invalid_domain', message: e.message };
    }
    throw e;
  }

  const key = CACHE_PREFIX + domain;
  const cached = await readCache(deps.store, key);
  if (cached) {
    const ageSeconds = (now() - Date.parse(cached.report.generatedAt)) / 1000;
    const useCache = options.fresh ? ageSeconds < config.recheckCooldownSeconds : true;
    if (useCache) {
      return {
        ok: true,
        report: cached.report,
        previous: cached.previous,
        cached: true,
        rate: null,
      };
    }
  }

  const rate = await consume(deps.store, client, config.scanPolicy, now());
  if (!rate.allowed) {
    return {
      ok: false,
      error: 'rate_limited',
      message: `Too many checks. Try again in ${rate.retryAfter} seconds.`,
      rate,
    };
  }

  let report: PublicReport;
  try {
    report = toPublicReport(await (deps.diagnose ?? diagnose)(domain));
  } catch {
    return { ok: false, error: 'scan_failed', message: 'The scan could not be completed.' };
  }

  // A scan that could not observe anything says nothing about the site: never cache it.
  if (report.grade === 'unknown') {
    return { ok: true, report, previous: cached?.report, cached: false, rate };
  }

  const entry: CachedReport = { report, previous: cached?.report };
  await deps.store.put(key, JSON.stringify(entry), config.cacheTtlSeconds);
  return { ok: true, report, previous: cached?.report, cached: false, rate };
}

async function readCache(store: KeyValueStore, key: string): Promise<CachedReport | null> {
  try {
    const raw = await store.get(key);
    return raw ? (JSON.parse(raw) as CachedReport) : null;
  } catch {
    return null;
  }
}
