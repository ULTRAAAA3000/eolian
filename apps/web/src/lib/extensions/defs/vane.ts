import { ExtensionError, type ExtensionDef } from '../types';
import { VANE_ORIGIN, VaneApiError, VaneClient } from '../vane/client';

/**
 * Vane connects through its own consent page (vaneapp.dev/connect/eolian): the person signs in or
 * creates a Vane account, presses Allow, and Vane returns a one-time code that is traded here for
 * a key named "Eolian". A key can also be pasted by hand.
 */
export const vane: ExtensionDef = {
  id: 'vane',
  name: 'Vane',
  category: 'Social media',
  accent: '#6d5efc',
  tagline: 'Plan, write and schedule social posts for your site.',
  description:
    'Vane runs your social media from one place. Connect it to write posts, schedule them across your channels, see how they perform and answer replies, without leaving Eolian.',
  features: [
    'Post composer',
    'Simple analytics',
    'Inbox for replies',
    'New blog posts announced for you',
    'Telegram, Bluesky, Mastodon and more',
  ],
  provider: { name: 'Vane', url: VANE_ORIGIN },
  status: 'available',
  home: '/dashboard/extensions/vane/post',
  onDisconnect: ({ core, accountId }) => core.disableAnnouncements(accountId),
  connect: {
    secretLabel: 'Vane API key',
    secretPlaceholder: 'cpost_live_…',
    signupUrl: `${VANE_ORIGIN}/login?mode=register`,
    authorizeUrl: ({ state, redirectUri }) =>
      `${VANE_ORIGIN}/connect/eolian?${new URLSearchParams({ state, redirect_uri: redirectUri })}`,
    async exchange({ code, redirectUri, fetch: f }) {
      let res: Response;
      try {
        res = await f(`${VANE_ORIGIN}/api/connect/eolian-exchange`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: 'application/json' },
          body: JSON.stringify({ code, redirect_uri: redirectUri }),
          signal: AbortSignal.timeout(15_000),
        });
      } catch {
        throw new ExtensionError('Vane did not answer. Try again in a moment.');
      }
      const d = (await res.json().catch(() => null)) as {
        ok?: boolean;
        key?: string;
        mode?: string;
        error?: string;
      } | null;
      if (!res.ok || !d?.ok || typeof d.key !== 'string') {
        throw new ExtensionError(
          typeof d?.error === 'string' && d.error.length < 400
            ? d.error
            : 'Vane did not accept the connection.',
        );
      }
      return { secret: d.key, meta: { label: d.mode === 'test' ? 'Test mode' : 'Live' } };
    },
    async verify(secret, { fetch: f }) {
      if (!/^cpost_(live|test)_[A-Za-z0-9]{24}$/.test(secret)) {
        throw new ExtensionError(
          'That is not a Vane Post key (it looks like cpost_live_… or cpost_test_…).',
        );
      }
      try {
        const me = await new VaneClient(secret, f).me();
        return { secret, meta: { label: me.mode === 'test' ? 'Test mode' : 'Live' } };
      } catch (e) {
        if (e instanceof VaneApiError && e.keyRejected) {
          throw new ExtensionError(
            'Vane does not know this key. Check it was copied whole and not revoked.',
          );
        }
        throw e;
      }
    },
  },
};
