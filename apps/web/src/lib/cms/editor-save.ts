import { CoreError, type Core, type RegionEdit } from '@eolian/core';

const IMAGE_TYPES: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/avif': 'avif',
};

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  });

const str = (v: unknown, max: number) => (typeof v === 'string' && v.length <= max ? v : undefined);

/** Only the fields the editor sends, with their sizes bounded. */
function parseEdits(raw: string): RegionEdit[] {
  let list: unknown;
  try {
    list = JSON.parse(raw);
  } catch {
    list = null;
  }
  if (!Array.isArray(list) || list.length > 500) {
    throw new CoreError('invalid', 'The changes could not be read.');
  }
  return list.map((e: Record<string, unknown>) => {
    const edit: RegionEdit = { id: Number(e?.id) };
    const html = str(e?.html, 100_000);
    const href = str(e?.href, 2000);
    const alt = str(e?.alt, 300);
    if (html !== undefined) edit.html = html;
    if (href !== undefined) edit.href = href;
    if (alt !== undefined) edit.alt = alt;
    return edit;
  });
}

/**
 * Saves what was changed on the page into the draft. New pictures arrive as files named
 * `picture-<region id>` and become files of the site.
 */
export async function savePage(core: Core, siteId: string, form: FormData): Promise<Response> {
  try {
    const path = String(form.get('path') ?? '');
    const file = (await core.listFiles(siteId, 'draft')).find((f) => f.path === path);
    if (!file || file.hash !== form.get('hash')) {
      throw new CoreError(
        'conflict',
        'This page was changed elsewhere (by your agent, or in another tab). Reload and try again.',
      );
    }
    const edits = parseEdits(String(form.get('edits') ?? '[]'));
    const uploads: { path: string; content: Uint8Array }[] = [];
    for (const [key, value] of form.entries()) {
      const id = /^picture-(\d+)$/.exec(key)?.[1];
      if (!id || !(value instanceof File) || value.size === 0) continue;
      const ext = IMAGE_TYPES[value.type];
      if (!ext) throw new CoreError('invalid', 'Pictures must be PNG, JPEG, WebP, GIF or AVIF.');
      if (value.size > 5 * 1024 * 1024) throw new CoreError('limit', 'Pictures can be up to 5 MB.');
      const name = `images/upload-${crypto.randomUUID().slice(0, 8)}.${ext}`;
      uploads.push({ path: name, content: new Uint8Array(await value.arrayBuffer()) });
      let edit = edits.find((e) => e.id === Number(id));
      if (!edit) edits.push((edit = { id: Number(id) }));
      edit.src = `/${name}`;
    }
    if (uploads.length) await core.writeDraft(siteId, uploads);
    await core.editPage(siteId, path, { edits });
    return json(200, { ok: true });
  } catch (e) {
    if (!(e instanceof CoreError)) throw e;
    return json(e.code === 'conflict' ? 409 : 400, { ok: false, error: e.message });
  }
}
