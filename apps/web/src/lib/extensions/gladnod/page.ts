import type { Account, Core, Site } from '@eolian/core';
import { getCms, getExtensionRuntime } from '../../cms/runtime';
import { accountFromRequest } from '../../auth/flow';
import { isSameOrigin } from '../../auth/cookies';
import { getSecret } from '../flow';
import { ExtensionError } from '../types';
import { gladnodClient, Reconnect, type GladnodClient } from './client';
import { hostsOf, type Hosts } from './sites';

export interface GladnodPage {
  core: Core;
  account: Account;
  client: GladnodClient;
  dash: string;
  sitesDomain: string | undefined;
  /** Address of the extension's connect page (also where a lost connection is repaired). */
  connectPath: string;
}

/** Everything a Gladnod screen needs, or the response to send instead (sign in, connect first, 404). */
export async function openGladnod(request: Request): Promise<GladnodPage | Response> {
  const rt = await getExtensionRuntime();
  const cms = await getCms();
  if (!rt || !rt.vault || !cms) return new Response('Not found', { status: 404 });
  const account = await accountFromRequest(request, rt.core);
  if (!account)
    return Response.redirect(`${rt.dash}/signin?next=/dashboard/extensions/gladnod`, 303);
  const have = await getSecret({ core: rt.core, vault: rt.vault }, account.id, 'gladnod');
  const connectPath = '/dashboard/extensions/gladnod';
  if (!have) return Response.redirect(`${rt.dash}${connectPath}`, 303);
  return {
    core: rt.core,
    account,
    client: gladnodClient(have.secret),
    dash: rt.dash,
    sitesDomain: cms.sitesDomain,
    connectPath,
  };
}

export const forbidPost = (request: Request, p: GladnodPage) =>
  request.method === 'POST' && !isSameOrigin(request, p.dash)
    ? new Response('Forbidden', { status: 403 })
    : null;

export async function siteOf(
  p: GladnodPage,
  id: string,
): Promise<{ site: Site; hosts: Hosts } | null> {
  const site = await p.core.siteOfAccount(p.account.id, id);
  if (!site) return null;
  return { site, hosts: hostsOf(site, p.sitesDomain, await p.core.listDomains(site.id)) };
}

/** What to tell the person about a failure: Gladnod's own words, or "connect again". */
export function problemText(e: unknown): { text: string; reconnect: boolean } {
  if (e instanceof Reconnect) return { text: e.message, reconnect: true };
  if (e instanceof ExtensionError) return { text: e.message, reconnect: false };
  throw e;
}
