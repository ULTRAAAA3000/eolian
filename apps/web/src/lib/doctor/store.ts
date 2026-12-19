/**
 * Tiny key-value abstraction used for report caching and rate-limit counters.
 *
 * Production: Workers KV (global, eventually consistent), bound as `DOCTOR_KV`.
 * Fallback:   per-isolate memory. Good enough for local dev and for a first deploy
 *             before the namespace exists; state is then NOT shared between isolates.
 */
export interface KeyValueStore {
  get(key: string): Promise<string | null>;
  /** `ttlSeconds` is clamped to the backend minimum (KV: 60). */
  put(key: string, value: string, ttlSeconds: number): Promise<void>;
}

/** Subset of the Workers KV API we rely on (keeps this module testable). */
export interface KvLike {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
}

export class KvStore implements KeyValueStore {
  constructor(private readonly kv: KvLike) {}
  get(key: string) {
    return this.kv.get(key);
  }
  put(key: string, value: string, ttlSeconds: number) {
    return this.kv.put(key, value, { expirationTtl: Math.max(60, Math.ceil(ttlSeconds)) });
  }
}

export class MemoryStore implements KeyValueStore {
  private readonly map = new Map<string, { value: string; expires: number }>();
  constructor(
    private readonly maxEntries = 500,
    private readonly now: () => number = Date.now,
  ) {}

  async get(key: string) {
    const hit = this.map.get(key);
    if (!hit) return null;
    if (hit.expires <= this.now()) {
      this.map.delete(key);
      return null;
    }
    return hit.value;
  }

  async put(key: string, value: string, ttlSeconds: number) {
    if (this.map.size >= this.maxEntries) {
      const t = this.now();
      for (const [k, v] of this.map) if (v.expires <= t) this.map.delete(k);
      // Still full: drop the oldest insertion (Map keeps insertion order).
      while (this.map.size >= this.maxEntries) this.map.delete(this.map.keys().next().value!);
    }
    this.map.delete(key);
    this.map.set(key, { value, expires: this.now() + ttlSeconds * 1000 });
  }
}
