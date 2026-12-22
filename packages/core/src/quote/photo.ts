/** Photos a stranger attaches to a request: pictures only, judged by content, metadata cut. */
import { CoreError } from '../errors';
import { pictureKind, safeFile } from '../files';

export const PHOTO_LIMITS = {
  perRequest: 4,
  bytes: 1_500_000,
  /** All request photos of one site together. */
  perSiteBytes: 200_000_000,
  /** Pixels on a side; a tiny file can declare a huge picture. */
  side: 8000,
} as const;

export type PhotoKind = 'jpeg' | 'png' | 'webp';

export function cleanPhoto(bytes: Uint8Array): { kind: PhotoKind; bytes: Uint8Array } {
  if (bytes.length > PHOTO_LIMITS.bytes)
    throw new CoreError('limit', 'A photo can be at most 1.5 MB.');
  const kind = pictureKind(bytes);
  if (kind !== 'jpeg' && kind !== 'png' && kind !== 'webp')
    throw new CoreError('invalid', 'Send JPEG, PNG or WebP photos.');
  return { kind, bytes: safeFile(`photo.${kind === 'jpeg' ? 'jpg' : kind}`, bytes) };
}
