/** Watch: what Eolian keeps an eye on after a site is published. */

export type WatchKind = 'link' | 'form' | 'mail' | 'domain' | 'fact' | 'rules';

/** A repair Eolian can write into the draft by itself. Publishing it stays with the owner. */
export type WatchFix = { type: 'unlink'; url: string };

export interface WatchIssue {
  /** Stable while the problem stays the same. */
  key: string;
  kind: WatchKind;
  title: string;
  detail: string;
  /** The page it was found on. */
  path?: string;
  fix?: WatchFix;
  /** Dashboard screen where the owner deals with it: `messages`, `facts`, `warden`. */
  screen?: 'messages' | 'facts' | 'warden';
}

export interface StoredIssue extends WatchIssue {
  since: number;
  dismissed: boolean;
}

/** `gone` only when the address certainly leads nowhere; anything doubtful is `unknown`. */
export type LinkState = 'ok' | 'gone' | 'unknown';

/** Everything that needs the network, so that the core stays without one. */
export interface WatchNet {
  link(url: string): Promise<LinkState>;
  /** When the registration of a domain ends, or null when the registry does not say. */
  domainExpiry(hostname: string): Promise<number | null>;
}
