import { readFileSync, statSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { byteRange, sliceStream } from '../src/lib/range';
import { FILM } from '../src/lib/video';

const publicFile = (path: string) => new URL(`../public${path}`, import.meta.url);

describe('the product film', () => {
  it('fits the 25 MiB limit of a static asset and comes with poster and captions', () => {
    expect(statSync(publicFile(FILM.file)).size).toBeLessThan(25 * 1024 * 1024);
    expect(statSync(publicFile(FILM.file)).size).toBe(FILM.bytes);
    expect(statSync(publicFile(FILM.poster)).size).toBeGreaterThan(0);
    expect(readFileSync(publicFile(FILM.captions), 'utf8')).toMatch(/^WEBVTT\n/);
  });

  it('reads the ranges browsers send', () => {
    expect(byteRange(null, 10)).toBeNull();
    expect(byteRange('bytes=0-1', 10)).toEqual({ start: 0, end: 1 });
    expect(byteRange('bytes=4-', 10)).toEqual({ start: 4, end: 9 });
    expect(byteRange('bytes=-3', 10)).toEqual({ start: 7, end: 9 });
    expect(byteRange('bytes=5-99', 10)).toEqual({ start: 5, end: 9 });
    expect(byteRange('bytes=10-', 10)).toBe('unsatisfiable');
    expect(byteRange('bytes=5-2', 10)).toBeNull();
  });

  it('cuts a range out of a stream that arrives in pieces', async () => {
    const source = () =>
      new ReadableStream<Uint8Array>({
        start(c) {
          for (const part of [
            [0, 1, 2],
            [3, 4, 5],
            [6, 7, 8],
          ])
            c.enqueue(new Uint8Array(part));
          c.close();
        },
      });
    const read = async (a: number, b: number) => [
      ...new Uint8Array(await new Response(sliceStream(source(), a, b)).arrayBuffer()),
    ];
    expect(await read(0, 1)).toEqual([0, 1]);
    expect(await read(4, 7)).toEqual([4, 5, 6, 7]);
    expect(await read(8, 8)).toEqual([8]);
  });
});
