import type { APIRoute } from 'astro';
import { getExtensionRuntime } from '../../../../lib/cms/runtime';
import { accountFromRequest, redirect } from '../../../../lib/auth/flow';
import { signInPath } from '../../../../lib/auth/next';
import { dashParamId } from '../../../../lib/hosts';
import { extensionById } from '../../../../lib/extensions/registry';
import { finishConnect } from '../../../../lib/extensions/flow';

export const prerender = false;

/** The provider sends the person back here after Allow (?state=&code=). */
export const GET: APIRoute = async ({ request, url }) => {
  const rt = await getExtensionRuntime();
  const def = extensionById(dashParamId(url));
  if (!rt || !rt.vault || !def) return new Response('Not found', { status: 404 });
  const account = await accountFromRequest(request, rt.core);
  if (!account) return redirect(signInPath(`/dashboard/extensions/${def.id}`));
  return finishConnect(request, { core: rt.core, vault: rt.vault, dash: rt.dash }, def, account);
};
