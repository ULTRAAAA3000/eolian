import type { APIRoute } from 'astro';
import { getCms } from '../../lib/cms/runtime';
import { authServerMetadata, metadataResponse } from '../../lib/oauth/http';

export const prerender = false;

export const GET: APIRoute = async () => {
  const cms = await getCms();
  return cms
    ? metadataResponse(authServerMetadata(cms.origin, cms.dashOrigin))
    : new Response('Not found', { status: 404 });
};
