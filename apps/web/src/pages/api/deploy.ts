import type { APIRoute } from 'astro';
import { getCms, siteUrl } from '../../lib/cms/runtime';
import { getDoctorDeps } from '../../lib/doctor/runtime';
import { handleDeploy } from '../../lib/import/http';

export const prerender = false;

export const ALL: APIRoute = async ({ request }) => {
  const cms = await getCms();
  if (!cms) return new Response('Not found', { status: 404 });
  return handleDeploy(request, {
    core: cms.core,
    store: getDoctorDeps().store,
    liveUrl: (site) => siteUrl(cms, site),
    claimUrl: (code) => `${cms.dashOrigin}/claim?c=${encodeURIComponent(code)}`,
  });
};
