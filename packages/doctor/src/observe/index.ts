import type { CertInfo, Observation } from '../types';
import { normalizeDomain } from '../domain';
import { DEFAULT_LIMITS, type SafeFetchLimits } from '../ssrf';
import { DnsClient, observeDns } from './dns';
import { observeRdap } from './rdap';
import { observeHttp } from './http';
import { observeAi } from './ai';

export interface ObserveOptions {
  /** Defaults to global fetch. Inject a mock in tests. */
  fetch?: typeof fetch;
  /** DoH endpoints (default: Cloudflare, then Google). */
  dohEndpoints?: string[];
  limits?: Partial<SafeFetchLimits>;
  /**
   * Optional certificate lookup. Workers cannot read peer certificates, so expiry
   * checks need an external source (e.g. a CT-log lookup or a probe service).
   */
  certProvider?: (host: string) => Promise<CertInfo | undefined>;
  /** Clock override for tests. */
  now?: () => Date;
}

/** Gathers all facts about a domain. Never throws on network failures; they are recorded in the observation. */
export async function observe(input: string, options: ObserveOptions = {}): Promise<Observation> {
  const domain = normalizeDomain(input);
  // Never pass the bare global `fetch` around: Workers throws "Illegal invocation" when it
  // is called as a method of another object (`deps.fetch(...)`), which broke every request.
  const f: typeof fetch = options.fetch ?? ((input, init) => fetch(input, init));
  const dns = new DnsClient({ fetch: f, endpoints: options.dohEndpoints });
  const deps = {
    fetch: f,
    resolve: (host: string) => dns.resolveAddresses(host),
    limits: { ...DEFAULT_LIMITS, ...options.limits },
  };

  const [rdap, dnsObs, http, certApex, certWww] = await Promise.all([
    observeRdap(domain, deps),
    observeDns(domain, dns),
    observeHttp(domain, deps),
    options.certProvider?.(domain).catch(() => undefined),
    options.certProvider?.(`www.${domain}`).catch(() => undefined),
  ]);

  // After the page probes: these follow the address the home page actually answered from.
  const ai = await observeAi(http, deps);

  return {
    domain,
    observedAt: (options.now?.() ?? new Date()).toISOString(),
    rdap,
    dns: dnsObs,
    http,
    tls: { ...(certApex ? { apex: certApex } : {}), ...(certWww ? { www: certWww } : {}) },
    ai,
  };
}

export { DnsClient } from './dns';
export { extractMetaRobots, hasNoindex } from './http';
