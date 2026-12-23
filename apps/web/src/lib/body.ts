/**
 * A request body is read into memory whole, and a chunked one declares no length, so a
 * content-length check alone does not bound it. These stop reading at the limit.
 */

/** The body, or null when it is over `max` bytes. */
export async function readBytes(request: Request, max: number): Promise<Uint8Array | null> {
  if (Number(request.headers.get('content-length') ?? 0) > max) return null;
  if (!request.body) return new Uint8Array();
  const parts: Uint8Array[] = [];
  let size = 0;
  const reader = request.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > max) {
      await reader.cancel();
      return null;
    }
    parts.push(value);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** The same request with its body already read, so text() and formData() are safe on it. */
export async function capped(request: Request, max: number): Promise<Request | null> {
  const bytes = await readBytes(request, max);
  if (!bytes) return null;
  return new Request(request.url, {
    method: request.method,
    headers: request.headers,
    body: request.body ? (bytes as Uint8Array<ArrayBuffer>) : null,
  });
}

/** Sign-in, report, claim and other small forms. */
export const SMALL_FORM = 64 * 1024;
