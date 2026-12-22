import type { ExtensionDef } from '../types';
import { ExtensionError } from '../types';
import { GLADNOD_ORIGIN, gladnodClient } from '../gladnod/client';
import { forgetAllBanners } from '../gladnod/sites';

export const gladnod: ExtensionDef = {
  id: 'gladnod',
  name: 'Gladnod',
  category: 'Privacy',
  accent: '#f5b700',
  tagline: 'A cookie banner for your site, set up in a click.',
  description:
    'Gladnod creates and manages the cookie banner for your site: look, regions, the cookies it finds, and where it appears. Eolian adds the banner script to your pages for you, so there is nothing to copy. Where the banner shows is up to you in Gladnod settings.',
  features: ['Banner designer', 'Cookie scan', 'Placement'],
  provider: { name: 'Gladnod', url: GLADNOD_ORIGIN },
  status: 'available',
  home: '/dashboard/extensions/gladnod/sites',
  connect: {
    secretLabel: 'Gladnod connection key',
    signupUrl: `${GLADNOD_ORIGIN}/signup`,
    // Gladnod signs the person in or up, asks them to Allow, and sends them back with a one-time code.
    authorizeUrl: ({ state, redirectUri }) =>
      `${GLADNOD_ORIGIN}/connect/eolian?${new URLSearchParams({ return: redirectUri, state })}`,
    async exchange({ code, redirectUri, fetch }) {
      const r = await gladnodClient(null, fetch).exchange(code, redirectUri);
      return { secret: r.token, meta: { label: r.account.email } };
    },
    async verify(secret, { fetch }) {
      if (!secret.startsWith('gnp_'))
        throw new ExtensionError('That is not a Gladnod connection key.');
      const a = await gladnodClient(secret, fetch).account();
      return { secret, meta: { label: a.account.email } };
    },
  },
  async onDisconnect({ secret, core, accountId, fetch }) {
    // The banner stops loading at once; the sites and their data stay in the person's Gladnod account.
    await forgetAllBanners(core, accountId);
    await gladnodClient(secret, fetch)
      .disconnect()
      .catch(() => undefined);
  },
};
