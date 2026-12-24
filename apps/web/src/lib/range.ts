/** One `bytes=` range against a file of `size` bytes. null: send the whole file. */
export function byteRange(
  header: string | null,
  size: number,
): { start: number; end: number } | 'unsatisfiable' | null {
  const m = /^bytes=(\d*)-(\d*)$/.exec(header ?? '');
  if (!m || (!m[1] && !m[2])) return null;
  const [, from, to] = m;
  // "-500" is the last 500 bytes.
  const start = from ? Number(from) : Math.max(0, size - Number(to));
  const end = from && to ? Math.min(Number(to), size - 1) : size - 1;
  if (from && to && Number(to) < start) return null;
  return start < size ? { start, end } : 'unsatisfiable';
}

/** Bytes start..end (inclusive) of a stream, without holding the whole file in memory. */
export function sliceStream(
  body: ReadableStream<Uint8Array>,
  start: number,
  end: number,
): ReadableStream<Uint8Array> {
  const reader = body.getReader();
  let at = 0;
  return new ReadableStream({
    async pull(out) {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) return out.close();
        const from = Math.max(0, start - at);
        const to = Math.min(value.length, end + 1 - at);
        at += value.length;
        if (to > from) out.enqueue(value.subarray(from, to));
        if (at > end) {
          out.close();
          return reader.cancel();
        }
        if (to > from) return;
      }
    },
    cancel: (reason) => reader.cancel(reason),
  });
}
