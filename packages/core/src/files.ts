import { CoreError } from './errors';
import { extensionOf } from './paths';

/**
 * What may be stored as a file of a site. Every write goes through here (dashboard uploads, the
 * page editor, agent tools, imports), so a file is judged by its content, not by its name.
 *
 * This is not an antivirus. It keeps programs and archives out, makes sure a picture, font or
 * video really is one, refuses active content in SVG and PDF, and cuts metadata and anything
 * appended after the end of a JPEG, PNG, GIF or WebP.
 */

const PROGRAMS = new Set(
  'exe dll so dylib msi msp apk aab ipa app bat cmd com scr sh bash ps1 vbs vbe jse wsf hta jar class zip rar 7z gz tgz tar bz2 xz iso img dmg pkg deb rpm lnk reg cpl docm xlsm pptm'.split(
    ' ',
  ),
);
const PICTURES = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'ico']);

const ascii = (b: Uint8Array, at: number, length: number) =>
  String.fromCharCode(...b.subarray(at, at + length));
const starts = (b: Uint8Array, ...head: number[]) => head.every((v, i) => b[i] === v);

const join = (parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};

type Kind = 'png' | 'jpeg' | 'gif' | 'webp' | 'avif' | 'ico';

export function pictureKind(b: Uint8Array): Kind | null {
  if (starts(b, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'png';
  if (starts(b, 0xff, 0xd8, 0xff)) return 'jpeg';
  if (ascii(b, 0, 6) === 'GIF87a' || ascii(b, 0, 6) === 'GIF89a') return 'gif';
  if (ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WEBP') return 'webp';
  if (ascii(b, 4, 4) === 'ftyp' && /avi[fs]/.test(ascii(b, 8, 24))) return 'avif';
  if (starts(b, 0, 0, 1, 0)) return 'ico';
  return null;
}

/** Keeps the picture, drops text, EXIF and whatever follows the last chunk. */
function cleanPng(b: Uint8Array): Uint8Array | null {
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const parts = [b.subarray(0, 8)];
  const drop = new Set(['tEXt', 'zTXt', 'iTXt', 'eXIf', 'tIME']);
  let at = 8;
  while (at + 12 <= b.length) {
    const length = view.getUint32(at);
    const type = ascii(b, at + 4, 4);
    const end = at + 12 + length;
    if (end > b.length || (at === 8 && type !== 'IHDR')) return null;
    if (!drop.has(type)) parts.push(b.subarray(at, end));
    if (type === 'IEND') return join(parts);
    at = end;
  }
  return null;
}

/** The rotation a camera recorded, 1 when there is none. */
function orientation(exif: Uint8Array): number {
  if (ascii(exif, 0, 6) !== 'Exif\0\0') return 1;
  const tiff = exif.subarray(6);
  if (tiff.length < 8) return 1;
  const view = new DataView(tiff.buffer, tiff.byteOffset, tiff.byteLength);
  const little = ascii(tiff, 0, 2) === 'II';
  const ifd = view.getUint32(4, little);
  if (ifd + 2 > tiff.length) return 1;
  const count = view.getUint16(ifd, little);
  for (let i = 0; i < count && ifd + 14 + i * 12 <= tiff.length; i++) {
    const at = ifd + 2 + i * 12;
    if (view.getUint16(at, little) === 0x0112) {
      const value = view.getUint16(at + 8, little);
      return value >= 1 && value <= 8 ? value : 1;
    }
  }
  return 1;
}

/** An EXIF block that says nothing but which way up the picture is. */
const orientationBlock = (value: number) =>
  new Uint8Array([
    0xff,
    0xe1,
    0,
    34,
    0x45,
    0x78,
    0x69,
    0x66,
    0,
    0,
    0x4d,
    0x4d,
    0,
    42,
    0,
    0,
    0,
    8,
    0,
    1,
    0x01,
    0x12,
    0,
    3,
    0,
    0,
    0,
    1,
    0,
    value,
    0,
    0,
    0,
    0,
    0,
    0,
  ]);

function cleanJpeg(b: Uint8Array): Uint8Array | null {
  const parts = [b.subarray(0, 2)];
  let at = 2;
  while (at + 2 <= b.length) {
    if (b[at] !== 0xff) return null;
    const marker = b[at + 1]!;
    if (marker === 0xff) {
      at++;
      continue;
    }
    if (marker === 0xd9) {
      parts.push(b.subarray(at, at + 2));
      return join(parts);
    }
    if (at + 4 > b.length) return null;
    const end = at + 2 + ((b[at + 2]! << 8) | b[at + 3]!);
    if (end > b.length) return null;
    const app = marker >= 0xe0 && marker <= 0xef;
    // JFIF, the colour profile and Adobe's colour flag change how it looks; the rest does not.
    const keep =
      marker !== 0xfe &&
      (!app ||
        marker === 0xe0 ||
        marker === 0xee ||
        (marker === 0xe2 && ascii(b, at + 4, 11) === 'ICC_PROFILE'));
    if (keep) parts.push(b.subarray(at, end));
    else if (marker === 0xe1) {
      const turn = orientation(b.subarray(at + 4, end));
      if (turn !== 1) parts.push(orientationBlock(turn));
    }
    at = end;
    if (marker === 0xda) {
      // Picture data runs to the next marker that is not stuffing or a restart.
      let i = at;
      while (i + 1 < b.length) {
        const next = b[i + 1]!;
        if (b[i] === 0xff && next !== 0 && !(next >= 0xd0 && next <= 0xd7) && next !== 0xff) break;
        i++;
      }
      if (i + 1 >= b.length) return null;
      parts.push(b.subarray(at, i));
      at = i;
    }
  }
  return null;
}

/** Walks the blocks of a GIF to its real end. */
function cleanGif(b: Uint8Array): Uint8Array | null {
  const table = (flags: number) => (flags & 0x80 ? 3 * (2 << (flags & 7)) : 0);
  let at = 13 + table(b[10] ?? 0);
  const skipBlocks = () => {
    while (at < b.length && b[at] !== 0) at += b[at]! + 1;
    at++;
  };
  while (at < b.length) {
    const block = b[at];
    if (block === 0x3b) return b.slice(0, at + 1);
    if (block === 0x21) {
      at += 2;
      skipBlocks();
    } else if (block === 0x2c) {
      at += 10 + table(b[at + 9] ?? 0) + 1;
      skipBlocks();
    } else return null;
  }
  return null;
}

function cleanWebp(b: Uint8Array): Uint8Array | null {
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const total = view.getUint32(4, true) + 8;
  if (total > b.length) return null;
  const parts: Uint8Array[] = [];
  let at = 12;
  while (at + 8 <= total) {
    const type = ascii(b, at, 4);
    const size = view.getUint32(at + 4, true);
    const end = at + 8 + size + (size % 2);
    if (end > total) return null;
    if (type !== 'EXIF' && type !== 'XMP ') {
      const chunk = b.slice(at, end);
      // The header flags that announce EXIF (8) and XMP (4).
      if (type === 'VP8X') chunk[8] = chunk[8]! & ~0x0c;
      parts.push(chunk);
    }
    at = end;
  }
  const body = join(parts);
  const head = b.slice(0, 12);
  new DataView(head.buffer).setUint32(4, body.length + 4, true);
  return join([head, body]);
}

const SVG_ACTIVE: [string, RegExp][] = [
  ['a script', /<\s*(?:\w+:)?script\b/i],
  ['an event handler', /[\s/"']on[a-z]{3,}\s*=/i],
  ['a javascript: link', /(?:j\s*a\s*v\s*a|v\s*b)\s*s\s*c\s*r\s*i\s*p\s*t\s*:/i],
  ['embedded HTML', /<\s*(?:\w+:)?(?:foreignObject|iframe|embed|object)\b/i],
  ['an XML entity definition', /<!ENTITY/i],
  // XSLT can write a whole page with scripts.
  ['a transformation stylesheet', /<\?xml-stylesheet(?![^>]{0,500}text\/css)/i],
];

const PDF_ACTIVE = /\/(?:JavaScript|JS|Launch|EmbeddedFile)(?=[\s/<>([]|$)/;

/** The readable part of a PDF: stream data is skipped, "#41" escapes in names are undone. */
const pdfObjects = (bytes: Uint8Array) => {
  const text = new TextDecoder('latin1').decode(bytes);
  // Found by hand: a file of nothing but opened streams would keep one regular expression busy.
  const opening = /\bstream\r?\n/g;
  let rest = '';
  let at = 0;
  for (let m; (m = opening.exec(text));) {
    const end = text.indexOf('endstream', opening.lastIndex);
    if (end < 0) break;
    rest += text.slice(at, m.index);
    at = opening.lastIndex = end + 'endstream'.length;
  }
  return (rest + text.slice(at)).replace(/#([0-9a-f]{2})/gi, (_, n: string) =>
    String.fromCharCode(parseInt(n, 16)),
  );
};

const MAGIC: Record<string, (b: Uint8Array) => boolean> = {
  woff: (b) => ascii(b, 0, 4) === 'wOFF',
  woff2: (b) => ascii(b, 0, 4) === 'wOF2',
  ttf: (b) => starts(b, 0, 1, 0, 0) || ascii(b, 0, 4) === 'true',
  otf: (b) => ascii(b, 0, 4) === 'OTTO' || starts(b, 0, 1, 0, 0),
  eot: (b) => b[34] === 0x4c && b[35] === 0x50,
  mp4: (b) => ascii(b, 4, 4) === 'ftyp',
  m4a: (b) => ascii(b, 4, 4) === 'ftyp',
  mov: (b) => ascii(b, 4, 4) === 'ftyp',
  webm: (b) => starts(b, 0x1a, 0x45, 0xdf, 0xa3),
  mp3: (b) => ascii(b, 0, 3) === 'ID3' || (b[0] === 0xff && (b[1]! & 0xe0) === 0xe0),
  ogg: (b) => ascii(b, 0, 4) === 'OggS',
  pdf: (b) => ascii(b, 0, 5) === '%PDF-',
};

/** The bytes to store for `path`, or an error saying why the file is not accepted. */
export function safeFile(path: string, bytes: Uint8Array): Uint8Array {
  const ext = extensionOf(path);
  const refuse = (why: string): never => {
    throw new CoreError('invalid', `${path}: ${why}`);
  };
  if (PROGRAMS.has(ext)) refuse('programs, scripts for computers and archives are not accepted.');
  if (PICTURES.has(ext)) {
    const kind = pictureKind(bytes) ?? refuse('this is not a picture, whatever its name says.');
    const clean =
      kind === 'png'
        ? cleanPng(bytes)
        : kind === 'jpeg'
          ? cleanJpeg(bytes)
          : kind === 'gif'
            ? cleanGif(bytes)
            : kind === 'webp'
              ? cleanWebp(bytes)
              : bytes;
    return clean ?? refuse('the picture is damaged.');
  }
  const magic = MAGIC[ext];
  if (magic) {
    if (!magic(bytes)) refuse(`this is not a .${ext} file, whatever its name says.`);
    if (ext === 'pdf' && PDF_ACTIVE.test(pdfObjects(bytes))) {
      refuse('PDFs with scripts or embedded files are not accepted.');
    }
    return bytes;
  }
  // Everything else has to be text: pages, styles, scripts, data.
  if (bytes.includes(0)) refuse('this kind of binary file is not accepted.');
  if (ext === 'svg') {
    const text = new TextDecoder()
      .decode(bytes)
      .replace(/&#(x?)([0-9a-f]+);?/gi, (_, x: string, n: string) =>
        String.fromCharCode(parseInt(n, x ? 16 : 10) || 32),
      );
    const found = SVG_ACTIVE.find(([, re]) => re.test(text));
    if (found) refuse(`SVG pictures with ${found[0]} are not accepted.`);
  }
  return bytes;
}
