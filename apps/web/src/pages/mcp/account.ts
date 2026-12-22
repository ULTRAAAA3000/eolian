import type { APIRoute } from 'astro';
import { handleMcpRequest } from '../../lib/doctor/mcp';
import { getDoctorDeps } from '../../lib/doctor/runtime';
import { getCms } from '../../lib/cms/runtime';
import { createCmsExtension } from '../../lib/cms/mcp';
import { unauthorized } from '../../lib/oauth/http';

export const prerender = false;

/**
 * MCP endpoint that requires sign-in: https://eolian.app/mcp/account
 * Clients that support OAuth discover the login from the 401 challenge. The open endpoint
 * (/mcp) keeps anonymous publishing and access tokens.
 */
export const ALL: APIRoute = async ({ request }) => {
  const cms = await getCms();
  if (!cms) return new Response('Not found', { status: 404 });
  // Signed-in limits are per account: hosted agents reach us from a few shared addresses.
  let caller: string | undefined;
  if (request.method === 'POST') {
    const bearer = /^Bearer\s+(\S+)$/i.exec(request.headers.get('authorization') ?? '')?.[1];
    const access = await cms.core.verifyAccess(bearer);
    if (!access) return unauthorized(cms.origin);
    caller = access.accountId;
  }
  const deps = getDoctorDeps();
  return handleMcpRequest(
    request,
    deps,
    createCmsExtension({
      core: cms.core,
      origin: cms.origin,
      dashOrigin: cms.dashOrigin,
      sitesDomain: cms.sitesDomain,
      builds: cms.builds,
      store: deps.store,
      mailer: cms.mailEnabled ? cms.mailer : undefined,
      browser: cms.browser,
      accountMode: true,
    }),
    caller,
  );
};
