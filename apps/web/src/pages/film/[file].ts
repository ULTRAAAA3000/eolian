import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { filmResponse } from '../../lib/film';

/** The Astro adapter adds this binding to the Worker. */
interface AssetsEnv {
  ASSETS: { fetch(url: URL): Promise<Response> };
}

export const prerender = false;

/** The film itself, with the partial answers that Safari and seeking need (lib/film.ts). */
export const GET: APIRoute = ({ request, params }) =>
  filmResponse(request, params.file ?? '', (env as unknown as AssetsEnv).ASSETS);
export const HEAD = GET;
