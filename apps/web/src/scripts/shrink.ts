/**
 * Phone photos are huge. Before upload they are redrawn no wider than 2400px, which also turns
 * them the right way up. The server still checks and cleans whatever arrives.
 */
const MAX_SIDE = 2400;

export async function shrink(file: File): Promise<File> {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type)) return file;
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas') as HTMLCanvasElement;
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    // Safari cannot write WebP and answers with PNG, which would be larger for a photo.
    const encode = (type: string) =>
      new Promise<Blob | null>((done) => canvas.toBlob(done, type, 0.85));
    let blob = await encode('image/webp');
    if (blob?.type !== 'image/webp') {
      blob = file.type === 'image/jpeg' ? await encode('image/jpeg') : await encode('image/png');
    }
    if (!blob || (scale === 1 && blob.size >= file.size)) return file;
    const stem = file.name.replace(/\.[^.]*$/, '');
    return new File([blob], `${stem}.${blob.type.split('/')[1]}`, { type: blob.type });
  } catch {
    return file;
  }
}
