import { CoreError } from './errors';

/**
 * Minimal zip reader for untrusted uploads (no dependencies; Workers and Node 22).
 *
 * Only the central directory is read up front, so a caller can choose which entries it wants
 * before anything is inflated: a repository archive full of sources costs nothing for the files
 * that are never published. Inflating is bounded by the size the caller allows, whatever the
 * headers claim (zip bombs).
 */

export interface ArchiveEntry {
  path: string;
  /** Size once unpacked, as the archive declares it. read() enforces it. */
  size: number;
  read(): Promise<Uint8Array>;
}

const EOCD = 0x06054b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;
const MAX_ENTRIES = 20_000;

const bad = () => new CoreError('invalid', 'Not a valid zip archive.');

export const isZip = (data: Uint8Array) =>
  data.length >= 22 && data[0] === 0x50 && data[1] === 0x4b && (data[2] === 3 || data[2] === 5);

/** Decompresses `data`, failing as soon as the output passes `max` bytes. */
export async function inflate(
  data: Uint8Array,
  format: 'deflate-raw' | 'gzip',
  max: number,
): Promise<Uint8Array> {
  const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream(format));
  const reader = stream.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > max) {
        await reader.cancel().catch(() => undefined);
        throw new CoreError('limit', 'The archive unpacks to more than it may.');
      }
      parts.push(value);
    }
  } catch (e) {
    if (e instanceof CoreError) throw e;
    throw new CoreError('invalid', 'The archive is damaged.');
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

export function readZip(data: Uint8Array): ArchiveEntry[] {
  if (!isZip(data)) throw bad();
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const u16 = (o: number) => view.getUint16(o, true);
  const u32 = (o: number) => view.getUint32(o, true);

  // The end record sits at the very end, after an optional comment of up to 64 KB.
  let end = -1;
  for (let i = data.length - 22; i >= Math.max(0, data.length - 22 - 0xffff); i--) {
    if (u32(i) === EOCD) {
      end = i;
      break;
    }
  }
  if (end < 0) throw bad();
  const count = u16(end + 10);
  let pos = u32(end + 16);
  if (count === 0xffff || pos === 0xffffffff || count > MAX_ENTRIES) {
    throw new CoreError('limit', 'The archive has too many files. Upload only the built site.');
  }

  const dec = new TextDecoder();
  const out: ArchiveEntry[] = [];
  for (let n = 0; n < count; n++) {
    if (pos + 46 > data.length || u32(pos) !== CENTRAL) throw bad();
    const flags = u16(pos + 8);
    const method = u16(pos + 10);
    const packed = u32(pos + 20);
    const size = u32(pos + 24);
    const nameLen = u16(pos + 28);
    const local = u32(pos + 42);
    if (pos + 46 + nameLen > data.length) throw bad();
    const path = dec.decode(data.subarray(pos + 46, pos + 46 + nameLen));
    const unixType = (u32(pos + 38) >>> 16) & 0xf000;
    pos += 46 + nameLen + u16(pos + 30) + u16(pos + 32);

    if (path.endsWith('/') || unixType === 0xa000) continue; // folders and symlinks
    out.push({
      path: path.replace(/^(\.\/)+/, ''),
      size,
      async read() {
        if (flags & 1) throw new CoreError('invalid', 'The zip is password protected.');
        if (method !== 0 && method !== 8)
          throw new CoreError('invalid', `${path}: unsupported zip compression.`);
        if (local + 30 > data.length || u32(local) !== LOCAL) throw bad();
        const start = local + 30 + u16(local + 26) + u16(local + 28);
        if (start + packed > data.length) throw bad();
        const raw = data.subarray(start, start + packed);
        const body = method === 0 ? raw.slice() : await inflate(raw, 'deflate-raw', size);
        if (body.length !== size) throw bad();
        return body;
      },
    });
  }
  return out;
}
