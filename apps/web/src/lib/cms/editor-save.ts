import { CoreError, isImagePath, type Core, type RegionEdit } from '@eolian/core';
import { imageFile } from './upload';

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
    // A picture already in the site, chosen from the library.
    const picked = str(e?.pick, 300);
    if (picked !== undefined && isImagePath(picked)) edit.src = `/${picked}`;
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
      const upload = await imageFile(value);
      uploads.push(upload);
      let edit = edits.find((e) => e.id === Number(id));
      if (!edit) edits.push((edit = { id: Number(id) }));
      edit.src = `/${upload.path}`;
    }
    if (uploads.length) await core.writeDraft(siteId, uploads);
    // A bound place typed over is a new value of the fact, in force everywhere at once.
    const facts = await core.factChangesOf(siteId, path, edits);
    await core.editPage(siteId, path, { edits });
    for (const fact of facts) await core.setFact(siteId, fact);
    return json(200, { ok: true, facts: facts.map((f) => f.label) });
  } catch (e) {
    if (!(e instanceof CoreError)) throw e;
    return json(e.code === 'conflict' ? 409 : 400, { ok: false, error: e.message });
  }
}
