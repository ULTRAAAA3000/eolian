/**
 * Heavy photos are made lighter as they are stored, by Cloudflare Images (the IMAGES binding).
 * Every file of a site is written through core.writeDraft, so this covers the dashboard, agents,
 * imports and moved sites alike. The name and format stay: nothing that points at a picture breaks.
 *
 * Images does the work outside the Worker's 128 MB. Its free plan allows 5,000 different
 * pictures a month; past that it answers with an error and the original is stored.
 */
import { extensionOf } from './paths';

/** Pictures under this size are left alone. */
export const SHRINK_MIN_BYTES = 200 * 1024;
/** Longest side of a stored photo: enough for a full-width picture on a large screen. */
export const SHRINK_MAX_SIDE = 2560;
/** The most the binding accepts, and so the heaviest photo that may arrive. */
export const SHRINK_MAX_INPUT = 20 * 1024 * 1024;
/** A photo that already fits and is this compact would only lose quality if encoded again. */
const COMPACT_BYTES_PER_PIXEL = 0.3;
const QUALITY = 85;
/** A new encoding that saves less than a tenth is not worth the lost detail. */
const WORTH = 0.9;

/** The part of the Cloudflare Images binding used here. */
export interface ImagesBinding {
  info(input: ReadableStream<Uint8Array>): Promise<{ width?: number; height?: number }>;
  input(input: ReadableStream<Uint8Array>): {
    transform(options: { width: number; height: number; fit: 'scale-down' }): {
      output(options: { format: ImageFormat; quality?: number }): Promise<{
        response(): Response;
      }>;
    };
  };
}

type ImageFormat = 'image/jpeg' | 'image/png' | 'image/webp';

const FORMATS: Record<string, ImageFormat> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
};

/** Whether a file of this name is one that gets lighter on the way in. */
export const isShrinkable = (path: string): boolean => extensionOf(path) in FORMATS;

const ascii = (b: Uint8Array, at: number, length: number) =>
  String.fromCharCode(...b.subarray(at, at + length));

/** APNG and animated WebP would come back as one still frame. */
function isAnimated(b: Uint8Array): boolean {
  if (ascii(b, 0, 4) === 'RIFF') return ascii(b, 12, 4) === 'VP8X' && (b[20]! & 0x02) !== 0;
  if (ascii(b, 1, 3) !== 'PNG') return false;
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  for (let at = 8; at + 12 <= b.length; at += 12 + view.getUint32(at)) {
    const type = ascii(b, at + 4, 4);
    if (type === 'acTL') return true;
    if (type === 'IDAT') break;
  }
  return false;
}

const stream = (bytes: Uint8Array) => new Blob([bytes as BlobPart]).stream();

/**
 * The lighter version of a picture that already passed files.ts, or null to store it as it is:
 * not worth it, not possible, or the service did not answer.
 */
export async function shrinkPicture(
  images: ImagesBinding,
  path: string,
  bytes: Uint8Array,
): Promise<Uint8Array | null> {
  const format = FORMATS[extensionOf(path)];
  if (!format || bytes.length < SHRINK_MIN_BYTES || bytes.length > SHRINK_MAX_INPUT) return null;
  // The content decides what a file is; a JPEG named .png stays as it was sent.
  const sent =
    bytes[0] === 0xff
      ? 'image/jpeg'
      : ascii(bytes, 1, 3) === 'PNG'
        ? 'image/png'
        : ascii(bytes, 8, 4) === 'WEBP'
          ? 'image/webp'
          : null;
  if (sent !== format || isAnimated(bytes)) return null;
  try {
    const { width, height } = await images.info(stream(bytes));
    if (!width || !height) return null;
    if (Math.max(width, height) <= SHRINK_MAX_SIDE) {
      // PNG is lossless: at the same size there is next to nothing to gain.
      if (format === 'image/png') return null;
      if (bytes.length <= width * height * COMPACT_BYTES_PER_PIXEL) return null;
    }
    const result = await images
      .input(stream(bytes))
      .transform({ width: SHRINK_MAX_SIDE, height: SHRINK_MAX_SIDE, fit: 'scale-down' })
      .output({ format, ...(format === 'image/png' ? {} : { quality: QUALITY }) });
    const response = result.response();
    if (!response.ok) return null;
    const out = new Uint8Array(await response.arrayBuffer());
    return out.length > 0 && out.length <= bytes.length * WORTH ? out : null;
  } catch (e) {
    console.error('Picture stored as it is', path, e);
    return null;
  }
}
