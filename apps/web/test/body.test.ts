import { describe, expect, it } from 'vitest';
import { capped, readBytes } from '../src/lib/body';

/** A chunked request: no content-length, so only reading can tell how big it is. */
function chunked(chunks: number, onPull: () => void = () => {}) {
  let sent = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(c) {
      onPull();
      if (sent++ < chunks) c.enqueue(new Uint8Array(1024).fill(97));
      else c.close();
    },
  });
  return new Request('https://eolian.test/f', {
    method: 'POST',
    body,
    duplex: 'half',
  } as RequestInit);
}

describe('security: request bodies are bounded while they are read', () => {
  it('stops reading a chunked body at the limit', async () => {
    let pulls = 0;
    expect(
      await readBytes(
        chunked(100_000, () => pulls++),
        4096,
      ),
    ).toBeNull();
    expect(pulls).toBeLessThan(10);
  });

  it('keeps a small body usable', async () => {
    const res = await capped(chunked(2), 4096);
    expect((await res!.text()).length).toBe(2048);
    const form = new FormData();
    form.set('a', 'b');
    const req = new Request('https://eolian.test/f', { method: 'POST', body: form });
    expect((await (await capped(req, 4096))!.formData()).get('a')).toBe('b');
  });
});
