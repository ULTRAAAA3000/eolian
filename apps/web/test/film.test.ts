import { existsSync, readFileSync, statSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { FILM, FILM_FILES, filmResponse, parseRange, PIECE } from '../src/lib/film';

const root = new URL('../public', import.meta.url).pathname;
const assets = {
  fetch: async (url: URL) =>
    existsSync(root + url.pathname)
      ? new Response(readFileSync(root + url.pathname))
      : new Response(null, { status: 404 }),
};
const file = FILM.small.split('/').pop()!;
const size = FILM_FILES[file]!.size;
const ask = (headers: Record<string, string> = {}, method = 'GET', name = file) =>
  filmResponse(new Request(`https://eolian.app/film/${name}`, { headers, method }), name, assets);
const whole = () => {
  const parts: Buffer[] = [];
  for (let i = 0; i * PIECE < size; i++) parts.push(readFileSync(piecePath(file, i)));
  return Buffer.concat(parts);
};
const piecePath = (name: string, i: number) =>
  `${root}/film/${name.replace('.mp4', '')}.${String(i).padStart(3, '0')}.bin`;

describe('the film', () => {
  it('has all its pieces, captions and poster in the public folder', () => {
    for (const [name, { size }] of Object.entries(FILM_FILES)) {
      for (let i = 0; i * PIECE < size; i++) {
        expect(statSync(piecePath(name, i)).size).toBe(Math.min(PIECE, size - i * PIECE));
      }
      expect(existsSync(piecePath(name, Math.ceil(size / PIECE)))).toBe(false);
    }
    for (const path of [FILM.captions, FILM.poster]) expect(existsSync(root + path)).toBe(true);
    for (const path of [FILM.large, FILM.small]) {
      expect(FILM_FILES[path.replace('/film/', '')]).toBeDefined();
    }
  });

  it('is sent whole when no range is asked', async () => {
    const res = await ask();
    expect(res.status).toBe(200);
    expect(res.headers.get('accept-ranges')).toBe('bytes');
    expect(Buffer.from(await res.arrayBuffer()).equals(whole())).toBe(true);
  });

  it('answers the two bytes Safari asks for first', async () => {
    const res = await ask({ range: 'bytes=0-1' });
    expect(res.status).toBe(206);
    expect(res.headers.get('content-range')).toBe(`bytes 0-1/${size}`);
    expect((await res.arrayBuffer()).byteLength).toBe(2);
  });

  it('joins a range that crosses pieces', async () => {
    const res = await ask({ range: `bytes=${PIECE - 5}-${PIECE + 9}` });
    expect(res.headers.get('content-length')).toBe('15');
    const got = Buffer.from(await res.arrayBuffer());
    expect(got.equals(whole().subarray(PIECE - 5, PIECE + 10))).toBe(true);
  });

  it('gives the end of the file, and refuses what lies outside', async () => {
    const tail = await ask({ range: 'bytes=-100' });
    expect(tail.headers.get('content-range')).toBe(`bytes ${size - 100}-${size - 1}/${size}`);
    expect((await tail.arrayBuffer()).byteLength).toBe(100);
    expect((await ask({ range: `bytes=${size}-` })).status).toBe(416);
  });

  it('sends the whole file when the range belongs to an older one', async () => {
    const res = await ask({ range: 'bytes=0-1', 'if-range': '"older"' });
    expect(res.status).toBe(200);
    await res.body?.cancel();
  });

  it('knows only its own files, and HEAD has no body', async () => {
    expect((await ask({}, 'GET', 'constructor')).status).toBe(404);
    const head = await ask({}, 'HEAD');
    expect(head.headers.get('content-length')).toBe(String(size));
    expect(head.body).toBeNull();
  });

  it('ignores ranges it does not understand', () => {
    expect(parseRange('bytes=5-2', 10)).toBeNull();
    expect(parseRange('bytes=0-1,4-5', 10)).toBeNull();
    expect(parseRange('bytes=-', 10)).toBeNull();
    expect(parseRange('bytes=4-99', 10)).toEqual({ start: 4, end: 9 });
  });
});
