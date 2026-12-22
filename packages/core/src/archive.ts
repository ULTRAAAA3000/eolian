import { safeFile } from './files';
import { CoreError } from './errors';
import { validatePath } from './paths';

/**
 * Minimal ustar reader/writer (no dependencies, works in Workers and Node). Sites are plain
 * files, so a tar of the live version is a complete, portable copy: `tar -xf site.tar && git init`.
 */

const BLOCK = 512;
const enc = new TextEncoder();
const dec = new TextDecoder();

function put(buf: Uint8Array, offset: number, value: string, length: number) {
  buf.set(enc.encode(value).subarray(0, length), offset);
}
const octal = (n: number, width: number) => n.toString(8).padStart(width - 1, '0');

function splitName(path: string): { name: string; prefix: string } | null {
  const bytes = enc.encode(path);
  if (bytes.length <= 100) return { name: path, prefix: '' };
  // Split on a "/" so that name <= 100 and prefix <= 155 bytes.
  for (let i = path.indexOf('/'); i !== -1; i = path.indexOf('/', i + 1)) {
    const prefix = path.slice(0, i);
    const name = path.slice(i + 1);
    if (enc.encode(name).length <= 100 && enc.encode(prefix).length <= 155) return { name, prefix };
  }
  return null;
}

export function writeTar(files: { path: string; content: Uint8Array }[], mtimeSec = 0): Uint8Array {
  const parts: Uint8Array[] = [];
  for (const f of files) {
    const split = splitName(f.path);
    if (!split) throw new CoreError('invalid', `Path too long to export: ${f.path}`);
    const h = new Uint8Array(BLOCK);
    put(h, 0, split.name, 100);
    put(h, 100, octal(0o644, 8), 8);
    put(h, 108, octal(0, 8), 8);
    put(h, 116, octal(0, 8), 8);
    put(h, 124, octal(f.content.length, 12), 12);
    put(h, 136, octal(mtimeSec, 12), 12);
    h.fill(0x20, 148, 156); // checksum field counts as spaces
    h[156] = 0x30; // regular file
    put(h, 257, 'ustar\0', 6);
    put(h, 263, '00', 2);
    put(h, 345, split.prefix, 155);
    let sum = 0;
    for (const b of h) sum += b;
    put(h, 148, `${octal(sum, 7)}\0 `, 8);
    parts.push(h, f.content);
    const pad = (BLOCK - (f.content.length % BLOCK)) % BLOCK;
    if (pad) parts.push(new Uint8Array(pad));
  }
  parts.push(new Uint8Array(BLOCK * 2));
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

export interface TarLimits {
  maxFiles: number;
  maxFileBytes: number;
  maxTotalBytes: number;
}

export interface ReadResult {
  files: { path: string; content: Uint8Array }[];
  /** Entries that were left out, with the reason. */
  skipped: { path: string; reason: string }[];
}

function readStr(b: Uint8Array, off: number, len: number): string {
  let end = off;
  while (end < off + len && b[end] !== 0) end++;
  return dec.decode(b.subarray(off, end));
}

/**
 * Reads a tar and returns site files. Untrusted input: every path goes through validatePath,
 * links/devices are ignored, a single top-level folder (GitHub-style archives) is stripped, and
 * ".git/" and other hidden entries are skipped instead of failing the whole import, as are files a site may not hold (files.ts).
 */
export function readTar(
  data: Uint8Array,
  limits: TarLimits,
  /** For callers that run safeFile themselves and want to report refusals their own way. */
  { keepRefused = false }: { keepRefused?: boolean } = {},
): ReadResult {
  const raw: { path: string; content: Uint8Array }[] = [];
  const skipped: ReadResult['skipped'] = [];
  let total = 0;
  let pos = 0;
  let longName: string | null = null;
  if (data.length < BLOCK) throw new CoreError('invalid', 'Not a valid tar archive.');
  while (pos + BLOCK <= data.length) {
    const h = data.subarray(pos, pos + BLOCK);
    if (h.every((x) => x === 0)) break;
    let sum = 0;
    for (let i = 0; i < BLOCK; i++) sum += i >= 148 && i < 156 ? 0x20 : h[i]!;
    if (sum !== parseInt(readStr(h, 148, 8).trim() || 'x', 8))
      throw new CoreError('invalid', 'Not a valid tar archive.');
    const sizeStr = readStr(h, 124, 12).trim();
    const size = /^[0-7]+$/.test(sizeStr) ? parseInt(sizeStr, 8) : NaN;
    if (!Number.isSafeInteger(size) || size < 0)
      throw new CoreError('invalid', 'Not a valid tar archive.');
    const type = String.fromCharCode(h[156] || 0x30);
    const bodyStart = pos + BLOCK;
    if (bodyStart + size > data.length) throw new CoreError('invalid', 'The archive is truncated.');
    const body = data.subarray(bodyStart, bodyStart + size);
    pos = bodyStart + Math.ceil(size / BLOCK) * BLOCK;

    if (type === 'L') {
      longName = readStr(body, 0, body.length);
      continue;
    }
    if (type === 'x' || type === 'g') {
      // PAX header: honour "path=" only.
      const m = /\d+ path=([^\n]+)\n/.exec(dec.decode(body));
      if (type === 'x' && m) longName = m[1]!;
      continue;
    }
    const prefix = readStr(h, 345, 155);
    const path = longName ?? (prefix ? `${prefix}/${readStr(h, 0, 100)}` : readStr(h, 0, 100));
    longName = null;
    if (type !== '0' && type !== '\0') {
      if (type !== '5') skipped.push({ path, reason: 'not a regular file' });
      continue;
    }
    if (raw.length >= limits.maxFiles)
      throw new CoreError('limit', `More than ${limits.maxFiles} files.`);
    if (size > limits.maxFileBytes)
      throw new CoreError('limit', `${path} is larger than the per-file limit.`);
    total += size;
    if (total > limits.maxTotalBytes)
      throw new CoreError('limit', 'The archive is larger than the site size limit.');
    raw.push({ path: path.replace(/^(\.\/)+/, ''), content: body.slice() });
  }

  // Strip one common top-level folder, as in `git archive --prefix` / GitHub downloads.
  let strip = '';
  const first = raw[0]?.path.split('/')[0];
  if (first && raw.length > 0 && raw.every((f) => f.path.startsWith(`${first}/`)))
    strip = `${first}/`;

  // The same path can appear twice in a tar; as with `tar -x`, the last entry wins.
  const last = new Map<string, number>();
  raw.forEach((f, i) => last.set(f.path, i));
  const files: ReadResult['files'] = [];
  for (const [i, f] of raw.entries()) {
    if (last.get(f.path) !== i) {
      skipped.push({ path: f.path.slice(strip.length), reason: 'duplicate entry' });
      continue;
    }
    const path = f.path.slice(strip.length);
    if (path.split('/').some((s) => s.startsWith('.') && s !== '.well-known')) {
      skipped.push({ path, reason: 'hidden file' });
      continue;
    }
    const err = validatePath(path);
    if (err) {
      skipped.push({ path, reason: err });
      continue;
    }
    try {
      if (!keepRefused) safeFile(path, f.content);
    } catch (e) {
      if (!(e instanceof CoreError)) throw e;
      skipped.push({ path, reason: e.message });
      continue;
    }
    files.push({ path, content: f.content });
  }
  return { files, skipped };
}
