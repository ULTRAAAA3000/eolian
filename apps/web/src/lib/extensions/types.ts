/**
 * The extension interface. Extensions are added by the Eolian team (there is no public upload),
 * one file per extension in ./defs, listed in ./registry.ts. Keep this file stable: other
 * extensions build on it.
 *
 * A connected extension holds one secret per account (an API key, a script id, ...), stored
 * sealed (vault.ts). Extension screens are ordinary Astro pages under
 * pages/dashboard/extensions/<id>/ and read the secret with `getSecret` (lib/extensions/flow.ts).
 */

import type { Core } from '@eolian/core';

export interface ConnectResult {
  /** The key or token that is stored (sealed) and later handed to the extension's screens. */
  secret: string;
  /** Non-secret details shown in the dashboard (handle, plan, ...). Small JSON, max ~4 KB. */
  meta?: Record<string, unknown>;
}

export interface ConnectContext {
  fetch: typeof fetch;
}

export interface DisconnectContext extends ConnectContext {
  secret: string;
  accountId: string;
  core: Core;
}

export interface ExtensionConnect {
  /**
   * The provider's consent page. It must send the user back to `redirectUri` with `state`
   * (unchanged) and a one-time `code`, or `error=access_denied`.
   */
  authorizeUrl(p: { state: string; redirectUri: string }): string;
  /** Server to server: trade the one-time code for the key. Throw `ExtensionError` on failure. */
  exchange(p: { code: string; redirectUri: string } & ConnectContext): Promise<ConnectResult>;
  /** Check a key the user pasted by hand. Throw `ExtensionError` when it is not valid. */
  verify(secret: string, ctx: ConnectContext): Promise<ConnectResult>;
  /** Wording on the manual form, e.g. "API key". */
  secretLabel: string;
  secretPlaceholder?: string;
  /** Where a person without an account on the provider signs up (shown as a link). */
  signupUrl?: string;
}

export interface ExtensionDef {
  /** Lowercase id, used in URLs and storage: /dashboard/extensions/<id>. */
  id: string;
  name: string;
  /** One line for the card. */
  tagline: string;
  /** A short paragraph for the detail page. */
  description: string;
  /** Short label on the catalog card, e.g. "Social media". */
  category: string;
  /** Brand colour (hex) that tints the card. */
  accent: string;
  /** What the person gets, short phrases. */
  features: string[];
  provider: { name: string; url: string };
  /**
   * `soon`: card is listed but cannot be connected yet. `builtin`: part of Eolian itself,
   * installed with one press and no key (./builtin.ts); `home` is its own page.
   */
  status: 'available' | 'soon' | 'builtin';
  connect?: ExtensionConnect;
  /** Connected only through the provider's consent page: no "paste a key" form. */
  noPaste?: boolean;
  /** Listed on the Connectors tab, under /dashboard/connectors, instead of the catalogue. */
  area?: 'connectors';
  /** A connector: the parts of Eolian it takes part in, shown on its row. */
  worksWith?: string[];
  /** Dashboard path of the extension's main screen, shown once connected. */
  home?: string;
  /**
   * Runs before the stored key is deleted (with the plain key): undo what the extension changed in
   * Eolian and tell the provider. Failures are ignored, the key is deleted either way.
   */
  onDisconnect?(ctx: DisconnectContext): Promise<void>;
}

/** A failure that is safe to show the person as-is. */
export class ExtensionError extends Error {}
