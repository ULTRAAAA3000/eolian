import { env } from 'cloudflare:workers';
import { getCms } from '../cms/runtime';
import { DEFAULT_CONFIG, type DoctorDeps } from './service';
import { KvStore, MemoryStore, type KeyValueStore, type KvLike } from './store';

/**
 * Optional bindings (all configurable, none required):
 *  - DOCTOR_KV                        Workers KV namespace: shared cache + rate-limit counters
 *  - DOCTOR_CACHE_TTL_SECONDS         report cache lifetime (default 600)
 *  - DOCTOR_SCAN_LIMIT                fresh scans per client per window (default 12)
 *  - DOCTOR_SCAN_WINDOW_SECONDS       window length (default 600)
 */
interface DoctorEnv {
  DOCTOR_KV?: KvLike;
  DOCTOR_CACHE_TTL_SECONDS?: string;
  DOCTOR_SCAN_LIMIT?: string;
  DOCTOR_SCAN_WINDOW_SECONDS?: string;
}

// Module scope: survives across requests within one isolate (used when KV is not bound).
let memory: MemoryStore | undefined;

function positiveInt(value: string | undefined, fallback: number): number {
  const n = Number.parseInt(value ?? '', 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

export function getDoctorDeps(): DoctorDeps {
  const e = env as unknown as DoctorEnv;
  let store: KeyValueStore;
  if (e.DOCTOR_KV) {
    store = new KvStore(e.DOCTOR_KV);
  } else {
    memory ??= new MemoryStore();
    store = memory;
  }
  return {
    store,
    onEvent: async (e) => {
      const cms = await getCms();
      await cms?.core.admin.recordDoctorEvent(e);
    },
    config: {
      cacheTtlSeconds: positiveInt(e.DOCTOR_CACHE_TTL_SECONDS, DEFAULT_CONFIG.cacheTtlSeconds),
      scanPolicy: {
        ...DEFAULT_CONFIG.scanPolicy,
        limit: positiveInt(e.DOCTOR_SCAN_LIMIT, DEFAULT_CONFIG.scanPolicy.limit),
        windowSeconds: positiveInt(
          e.DOCTOR_SCAN_WINDOW_SECONDS,
          DEFAULT_CONFIG.scanPolicy.windowSeconds,
        ),
      },
    },
  };
}
