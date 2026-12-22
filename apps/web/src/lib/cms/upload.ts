import { CoreError } from '@eolian/core';

export const IMAGE_TYPES: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/avif': 'avif',
};

/** An uploaded picture as a new file of the site. */
export async function imageFile(value: File): Promise<{ path: string; content: Uint8Array }> {
  const ext = IMAGE_TYPES[value.type];
  if (!ext) throw new CoreError('invalid', 'Pictures must be PNG, JPEG, WebP, GIF or AVIF.');
  // The limit in force is checked when the file is stored; this only bounds what is read.
  if (value.size > 10 * 1024 * 1024) throw new CoreError('limit', 'Pictures can be up to 10 MB.');
  const stem = value.name
    .replace(/\.[^.]*$/, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 30);
  return {
    path: `images/${stem || 'upload'}-${crypto.randomUUID().slice(0, 8)}.${ext}`,
    content: new Uint8Array(await value.arrayBuffer()),
  };
}
