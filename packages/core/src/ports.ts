import type { ImagesBinding } from './shrink';
/**
 * Storage ports. The core never touches D1 or R2 directly: it talks to these thin interfaces,
 * so the same code runs on Cloudflare (D1 + R2), in tests (node:sqlite + memory) and, later,
 * in the local mode (SQLite file + folder). See docs/core-architecture.md.
 */

/** The subset of the D1 API the core uses. Real D1 bindings satisfy it as is. */
export interface SqlDatabase {
  prepare(sql: string): SqlStatement;
  /** Must run all statements in one transaction (D1 `batch` does). */
  batch(statements: SqlStatement[]): Promise<{ meta?: { changes?: number } }[]>;
}

export interface SqlStatement {
  bind(...values: unknown[]): SqlStatement;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  run(): Promise<{ meta?: { changes?: number } }>;
  all<T = Record<string, unknown>>(): Promise<{ results: T[] }>;
}

/** Object storage for file contents. Keys are opaque to the store. */
export interface BlobStore {
  put(key: string, bytes: Uint8Array): Promise<void>;
  get(key: string): Promise<Uint8Array | null>;
  delete(key: string): Promise<void>;
}

/** Injectable clock and id source, so tests are deterministic. */
export interface Runtime {
  now(): number;
  /** Returns `prefix_` + random lowercase hex. */
  id(prefix: string): string;
}

export interface CoreDeps {
  db: SqlDatabase;
  blobs: BlobStore;
  runtime?: Runtime;
  /** Told after a publish has gone live (not after a rollback). Must not block or throw. */
  onPublished?: (siteId: string) => void;
  /** Cloudflare Images: heavy photos are stored lighter (shrink.ts). Absent: stored as sent. */
  images?: ImagesBinding;
}

export const systemRuntime: Runtime = {
  now: () => Date.now(),
  id(prefix) {
    const b = new Uint8Array(10);
    crypto.getRandomValues(b);
    return `${prefix}_${Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')}`;
  },
};
