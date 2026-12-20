import { CoreError } from './errors';

/**
 * Collections (menu items, products, reviews...). They are plain JSON files in the site,
 * `collections/<name>.json`, shaped `{ "items": [ { "id": "...", ... } ] }`. That makes them
 * part of drafts, checks, history and rollback for free, and pages can fetch them as static JSON.
 */

export const COLLECTION_NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;
export const ITEM_ID = /^[A-Za-z0-9_-]{1,60}$/;
export const MAX_ITEMS = 1000;
const MAX_ITEM_BYTES = 10_000;

export const collectionPath = (name: string) => `collections/${name}.json`;
export const isCollectionPath = (path: string) => /^collections\/[^/]+\.json$/.test(path);

export type Item = { id: string } & Record<string, unknown>;

/** Error message for an invalid collection file, or null. Used by check C-009. */
export function validateCollection(text: string): string | null {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return 'Collection file is not valid JSON.';
  }
  if (
    typeof v !== 'object' ||
    v === null ||
    Array.isArray(v) ||
    !Array.isArray((v as { items?: unknown }).items)
  ) {
    return 'Collection must be an object with an "items" array.';
  }
  const items = (v as { items: unknown[] }).items;
  if (items.length > MAX_ITEMS) return `A collection holds at most ${MAX_ITEMS} items.`;
  const seen = new Set<string>();
  for (const [i, it] of items.entries()) {
    if (typeof it !== 'object' || it === null || Array.isArray(it))
      return `Item ${i + 1} must be an object.`;
    const id = (it as { id?: unknown }).id;
    if (typeof id !== 'string' || !ITEM_ID.test(id))
      return `Item ${i + 1} needs an "id" of letters, digits, "-" or "_".`;
    if (seen.has(id)) return `Duplicate item id "${id}".`;
    seen.add(id);
  }
  return null;
}

export interface FileApi {
  readFile(siteId: string, path: string, ref?: 'live' | 'draft'): Promise<Uint8Array>;
  writeDraft(
    siteId: string,
    ops: { path: string; content: Uint8Array }[],
  ): Promise<{ rev: number }>;
  listFiles(siteId: string, ref?: 'live' | 'draft'): Promise<{ path: string }[]>;
}

const td = new TextDecoder();
const te = new TextEncoder();

export function checkName(name: unknown): string {
  if (typeof name !== 'string' || !COLLECTION_NAME.test(name)) {
    throw new CoreError(
      'invalid',
      'Collection name must be lowercase letters, digits and "-" (up to 40 characters).',
    );
  }
  return name;
}

/** Items as the draft sees them (falls back to the live version). */
export async function readItems(api: FileApi, siteId: string, name: string): Promise<Item[]> {
  checkName(name);
  try {
    const text = td.decode(await api.readFile(siteId, collectionPath(name), 'draft'));
    return validateCollection(text) ? [] : (JSON.parse(text).items as Item[]);
  } catch (e) {
    if (e instanceof CoreError && e.code === 'not_found') return [];
    throw e;
  }
}

export async function listCollections(
  api: FileApi,
  siteId: string,
): Promise<{ name: string; items: number }[]> {
  const files = (await api.listFiles(siteId, 'draft')).filter((f) => isCollectionPath(f.path));
  const out = [];
  for (const f of files) {
    const name = f.path.slice('collections/'.length, -'.json'.length);
    if (COLLECTION_NAME.test(name))
      out.push({ name, items: (await readItems(api, siteId, name)).length });
  }
  return out;
}

function slugId(item: Record<string, unknown>, taken: Set<string>): string {
  const seed =
    String(item.title ?? item.name ?? 'item')
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'item';
  let id = seed;
  for (let n = 2; taken.has(id); n++) id = `${seed}-${n}`;
  return id;
}

/** Insert or replace items by id; items without an id get one derived from title/name. */
export async function upsertItems(
  api: FileApi,
  siteId: string,
  name: string,
  incoming: unknown[],
): Promise<{ items: number; ids: string[] }> {
  checkName(name);
  if (!Array.isArray(incoming) || incoming.length === 0 || incoming.length > 50) {
    throw new CoreError('invalid', 'Give 1-50 items per call.');
  }
  const items = await readItems(api, siteId, name);
  const byId = new Map(items.map((i) => [i.id, i]));
  const ids: string[] = [];
  for (const raw of incoming) {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
      throw new CoreError('invalid', 'Each item must be an object.');
    }
    const rec = { ...(raw as Record<string, unknown>) };
    const given = rec.id;
    if (given !== undefined && (typeof given !== 'string' || !ITEM_ID.test(given))) {
      throw new CoreError('invalid', 'Item "id" may contain letters, digits, "-" and "_" only.');
    }
    const id = (given as string | undefined) ?? slugId(rec, new Set([...byId.keys(), ...ids]));
    const item = { ...rec, id } as Item;
    if (te.encode(JSON.stringify(item)).byteLength > MAX_ITEM_BYTES) {
      throw new CoreError('limit', `Item "${id}" is larger than ${MAX_ITEM_BYTES} bytes.`);
    }
    byId.set(id, item);
    ids.push(id);
  }
  if (byId.size > MAX_ITEMS)
    throw new CoreError('limit', `A collection holds at most ${MAX_ITEMS} items.`);
  const all = [...byId.values()];
  await api.writeDraft(siteId, [
    {
      path: collectionPath(name),
      content: te.encode(JSON.stringify({ items: all }, null, 2) + '\n'),
    },
  ]);
  return { items: all.length, ids };
}

export async function removeItems(
  api: FileApi,
  siteId: string,
  name: string,
  ids: unknown[],
): Promise<{ removed: number; items: number }> {
  checkName(name);
  if (!Array.isArray(ids) || ids.length === 0 || !ids.every((i) => typeof i === 'string')) {
    throw new CoreError('invalid', '"ids" must be a non-empty array of strings.');
  }
  const items = await readItems(api, siteId, name);
  const drop = new Set(ids as string[]);
  const kept = items.filter((i) => !drop.has(i.id));
  if (kept.length === items.length) return { removed: 0, items: items.length };
  await api.writeDraft(siteId, [
    {
      path: collectionPath(name),
      content: te.encode(JSON.stringify({ items: kept }, null, 2) + '\n'),
    },
  ]);
  return { removed: items.length - kept.length, items: kept.length };
}
