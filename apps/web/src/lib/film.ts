/**
 * The film about Eolian, shown from the home page and on /how-it-works.
 *
 * Static assets answer a range request with the whole file (200), and Safari refuses to play such
 * a video; one asset also may not be larger than 25 MiB. So the film is stored in pieces under
 * public/film and pages/film/[file].ts puts the asked range together.
 *
 * New version of the film: change the file names here (browsers keep the old ones for a year), then
 *   split -b 4M -d -a 3 --additional-suffix=.bin film.mp4 apps/web/public/film/<name>.
 * test/film.test.ts compares the sizes below with the pieces.
 */
export const PIECE = 4 * 1024 * 1024;

export const FILM_FILES: Record<string, { size: number }> = {
  'eolian-1080-1.mp4': { size: 28443645 },
  'eolian-720-1.mp4': { size: 12987171 },
};

export const FILM = {
  title: 'Eolian in two minutes',
  description:
    'A pottery studio gets a website by asking an AI for it, changes it by talking and by touch, sets its own rules and takes its first booking.',
  large: '/film/eolian-1080-1.mp4',
  small: '/film/eolian-720-1.mp4',
  captions: '/film/captions.vtt',
  poster: '/film/poster.webp',
  uploaded: '2026-12-24T09:00:00+02:00',
};

export const FILM_LD = {
  '@context': 'https://schema.org',
  '@type': 'VideoObject',
  name: FILM.title,
  description: FILM.description,
  thumbnailUrl: `https://eolian.app${FILM.poster}`,
  contentUrl: `https://eolian.app${FILM.large}`,
  uploadDate: FILM.uploaded,
  duration: 'PT2M',
  inLanguage: 'en',
};

export type Range = { start: number; end: number };

/** Reads a Range header. null: send everything; 'invalid': the range lies outside the file. */
export function parseRange(header: string | null, size: number): Range | null | 'invalid' {
  const m = /^bytes=(\d*)-(\d*)$/.exec(header?.trim() ?? '');
  if (!m || (!m[1] && !m[2])) return null;
  if (!m[1]) {
    const last = Number(m[2]);
    return last > 0 ? { start: Math.max(0, size - last), end: size - 1 } : 'invalid';
  }
  const start = Number(m[1]);
  const end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  if (start >= size) return 'invalid';
  return end < start ? null : { start, end };
}

/** Bytes start..end (inclusive), one piece in memory at a time and only as fast as they are read. */
export function readPieces(
  { start, end }: Range,
  load: (piece: number) => Promise<Uint8Array>,
): ReadableStream<Uint8Array> {
  let at = start;
  return new ReadableStream(
    {
      async pull(controller) {
        const piece = Math.floor(at / PIECE);
        const bytes = await load(piece);
        const from = at - piece * PIECE;
        const part = bytes.subarray(from, Math.min(PIECE, end + 1 - piece * PIECE));
        if (!part.length) throw new Error(`film piece ${piece} is too short`);
        at += part.length;
        controller.enqueue(part);
        if (at > end) controller.close();
      },
    },
    { highWaterMark: 0 },
  );
}

export async function filmResponse(
  request: Request,
  file: string,
  assets: { fetch(url: URL): Promise<Response> },
): Promise<Response> {
  const size = Object.hasOwn(FILM_FILES, file) ? FILM_FILES[file]!.size : 0;
  if (!size) return new Response('Not found', { status: 404 });
  const etag = `"${file}-${size}"`;
  const headers = new Headers({
    'accept-ranges': 'bytes',
    'content-type': 'video/mp4',
    'cache-control': 'public, max-age=31536000, immutable',
    etag,
  });
  if (request.headers.get('if-none-match') === etag) {
    return new Response(null, { status: 304, headers });
  }
  const ifRange = request.headers.get('if-range');
  const asked = ifRange && ifRange !== etag ? null : request.headers.get('range');
  const range = parseRange(asked, size);
  if (range === 'invalid') {
    headers.set('content-range', `bytes */${size}`);
    return new Response(null, { status: 416, headers });
  }
  const { start, end } = range ?? { start: 0, end: size - 1 };
  const length = end - start + 1;
  headers.set('content-length', String(length));
  if (range) headers.set('content-range', `bytes ${start}-${end}/${size}`);
  const status = range ? 206 : 200;
  if (request.method === 'HEAD') return new Response(null, { status, headers });

  const name = file.replace(/\.mp4$/, '');
  const body = readPieces({ start, end }, async (piece) => {
    const path = `/film/${name}.${String(piece).padStart(3, '0')}.bin`;
    const res = await assets.fetch(new URL(path, request.url));
    if (!res.ok) throw new Error(`film piece ${path}: ${res.status}`);
    return new Uint8Array(await res.arrayBuffer());
  });
  return new Response(withLength(body, length), { status, headers });
}

/** Workers send a content-length for a stream only when it goes through a FixedLengthStream. */
function withLength(body: ReadableStream<Uint8Array>, length: number) {
  const Fixed = (
    globalThis as { FixedLengthStream?: new (n: number) => TransformStream<Uint8Array, Uint8Array> }
  ).FixedLengthStream;
  return Fixed ? body.pipeThrough(new Fixed(length)) : body;
}
