export type SiteStatus = 'anonymous' | 'claimed' | 'suspended';
export type Author = 'agent' | 'user' | 'system';

export interface Site {
  id: string;
  accountId: string | null;
  slug: string;
  name: string;
  brief: string;
  status: SiteStatus;
  liveCommitId: string | null;
  createdAt: number;
  expiresAt: number | null;
}

export interface Commit {
  id: string;
  siteId: string;
  seq: number;
  parentId: string | null;
  kind: 'publish' | 'rollback';
  restoredFrom: string | null;
  author: Author;
  message: string;
  createdAt: number;
}

export interface FileEntry {
  path: string;
  hash: string;
  size: number;
}

export type DraftOp = { path: string; content: Uint8Array } | { path: string; delete: true };

export interface DraftStatus {
  exists: boolean;
  rev: number;
  /** True when the live version changed after this draft was started. */
  stale: boolean;
  changes: { path: string; change: 'added' | 'modified' | 'deleted' }[];
}
