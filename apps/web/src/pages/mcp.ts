import type { APIRoute } from 'astro';
import { handleMcpRequest } from '../lib/doctor/mcp';
import { getDoctorDeps } from '../lib/doctor/runtime';
import { getCms } from '../lib/cms/runtime';
import { createCmsExtension } from '../lib/cms/mcp';

export const prerender = false;

/** Public MCP endpoint (Streamable HTTP): https://eolian.app/mcp. Doctor tools, plus the CMS tools when D1/R2 are bound. */
export const ALL: APIRoute = async ({ request }) => {
  const deps = getDoctorDeps();
  const cms = request.method === 'POST' ? await getCms() : null;
  const ext = cms
    ? createCmsExtension({
        core: cms.core,
        origin: cms.origin,
        dashOrigin: cms.dashOrigin,
        sitesDomain: cms.sitesDomain,
        builds: cms.builds,
        store: deps.store,
        mailer: cms.mailEnabled ? cms.mailer : undefined,
        browser: cms.browser,
      })
    : undefined;
  return handleMcpRequest(request, deps, ext);
};
