import type { APIRoute } from 'astro';
import { getExtensionRuntime } from '../../../../lib/cms/runtime';
import { accountFromRequest } from '../../../../lib/auth/flow';
import { extensionById } from '../../../../lib/extensions/registry';
import { finishConnect } from '../../../../lib/extensions/flow';

export const prerender = false;

/** The provider sends the person back here after Allow (?state=&code=). */
export const GET: APIRoute = async ({ request, params }) => {
  const rt = await getExtensionRuntime();
  const def = extensionById(params.id ?? '');
  if (!rt || !rt.vault || !def) return new Response('Not found', { status: 404 });
  const account = await accountFromRequest(request, rt.core);
  if (!account) return Response.redirect(`${rt.dash}/signin`, 303);
  return finishConnect(request, { core: rt.core, vault: rt.vault, dash: rt.dash }, def, account);
};
