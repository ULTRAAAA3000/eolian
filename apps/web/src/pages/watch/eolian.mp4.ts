import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { byteRange, sliceStream } from '../../lib/range';
import { FILM } from '../../lib/video';

// The film with byte ranges (lib/video.ts). HEAD is answered by the same handler.
export const prerender = false;

export const GET: APIRoute = async ({ request, url }) => {
  const assets = (env as unknown as { ASSETS: { fetch(r: Request): Promise<Response> } }).ASSETS;
  const file = await assets.fetch(new Request(new URL(FILM.file, url)));
  if (!file.ok || !file.body) return new Response('Not found', { status: 404 });
  const size = FILM.bytes;

  const headers = new Headers({
    'content-type': 'video/mp4',
    'accept-ranges': 'bytes',
    'cache-control': 'public, max-age=86400',
  });
  const etag = file.headers.get('etag');
  if (etag) headers.set('etag', etag);

  const range = byteRange(request.headers.get('range'), size);
  if (range === 'unsatisfiable') {
    headers.set('content-range', `bytes */${size}`);
    return new Response(null, { status: 416, headers });
  }
  const { start, end } = range ?? { start: 0, end: size - 1 };
  const length = end - start + 1;
  headers.set('content-length', String(length));
  if (range) headers.set('content-range', `bytes ${start}-${end}/${size}`);
  let body: ReadableStream<Uint8Array> | null = null;
  if (request.method !== 'HEAD') {
    body = range ? sliceStream(file.body, start, end) : file.body;
    // Workers only send Content-Length for a stream of declared length.
    const Fixed = (
      globalThis as {
        FixedLengthStream?: new (n: number) => TransformStream<Uint8Array, Uint8Array>;
      }
    ).FixedLengthStream;
    if (Fixed) body = body.pipeThrough(new Fixed(length));
  } else {
    await file.body.cancel();
  }
  return new Response(body, { status: range ? 206 : 200, headers });
};
