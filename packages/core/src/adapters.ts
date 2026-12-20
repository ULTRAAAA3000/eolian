import type { BlobStore } from './ports';

/** Structural subset of an R2 bucket binding. */
export interface R2BucketLike {
  put(key: string, value: Uint8Array): Promise<unknown>;
  get(key: string): Promise<{ arrayBuffer(): Promise<ArrayBuffer> } | null>;
  delete(key: string): Promise<void>;
}

export function r2BlobStore(bucket: R2BucketLike): BlobStore {
  return {
    async put(key, bytes) {
      await bucket.put(key, bytes);
    },
    async get(key) {
      const o = await bucket.get(key);
      return o ? new Uint8Array(await o.arrayBuffer()) : null;
    },
    delete: (key) => bucket.delete(key),
  };
}

/** In-memory store for tests and the future local mode. */
export class MemoryBlobStore implements BlobStore {
  readonly map = new Map<string, Uint8Array>();
  async put(key: string, bytes: Uint8Array) {
    this.map.set(key, bytes.slice());
  }
  async get(key: string) {
    return this.map.get(key)?.slice() ?? null;
  }
  async delete(key: string) {
    this.map.delete(key);
  }
}
