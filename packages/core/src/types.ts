export type SiteStatus = 'anonymous' | 'claimed' | 'suspended';
export type Author = 'agent' | 'user' | 'system';
/** 'ask': agents need the owner's OK to publish. 'auto': they publish on their own. */
export type PublishMode = 'ask' | 'auto';

export interface PublishRequest {
  siteId: string;
  message: string;
  status: 'pending' | 'rejected' | 'published';
  /** What the owner wrote when sending the changes back. */
  note: string;
  commitSeq: number | null;
  createdAt: number;
  decidedAt: number | null;
}

export interface Site {
  id: string;
  accountId: string | null;
  slug: string;
  name: string;
  brief: string;
  status: SiteStatus;
  publishMode: PublishMode;
  /** Whether a claimed site shows the "Made with Eolian" line. */
  badge: boolean;
  /** Set for a site hosted elsewhere that only uses Eolian's forms, booking and quotes. */
  externalUrl: string | null;
  /** When our block was last loaded from that address. */
  externalSeenAt: number | null;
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
