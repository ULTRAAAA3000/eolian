import type { APIRoute } from 'astro';
import { getCms } from '../../../lib/cms/runtime';
import { getDoctorDeps } from '../../../lib/doctor/runtime';
import { handleSubmission } from '../../../lib/forms/handler';

export const prerender = false;

export const ALL: APIRoute = async ({ request, params }) => {
  const cms = await getCms();
  if (!cms) return new Response('Not found', { status: 404 });
  return handleSubmission(request, params.site ?? '', params.form ?? '', {
    core: cms.core,
    origin: cms.origin,
    dashOrigin: cms.dashOrigin,
    store: getDoctorDeps().store,
    mailer: cms.mailer,
  });
};
