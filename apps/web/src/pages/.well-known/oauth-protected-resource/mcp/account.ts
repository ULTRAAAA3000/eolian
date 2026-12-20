import type { APIRoute } from 'astro';
import { getCms } from '../../../../lib/cms/runtime';
import { metadataResponse, protectedResourceMetadata } from '../../../../lib/oauth/http';

export const prerender = false;

export const GET: APIRoute = async () => {
  const cms = await getCms();
  return cms
    ? metadataResponse(protectedResourceMetadata(cms.origin))
    : new Response('Not found', { status: 404 });
};
