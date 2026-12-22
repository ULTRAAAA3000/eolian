import { CoreError } from './errors';
import { itemError, missingRefs, schemaError, type Schema } from './fields';
import { pagesError, RESERVED_IDS, type PagesConfig } from './pages-config';
import { transliterate } from './translit';

/**
 * Collections (menu items, products, reviews...). They are plain JSON files in the site,
 * `collections/<name>.json`, shaped `{ "schema"?: ..., "pages"?: ..., "items": [ { "id": "..." } ] }`.
 * That makes them part of drafts, checks, history and rollback for free, and pages can fetch
 * them as static JSON. "schema" types the fields (fields.ts), "pages" turns items into pages
 * (dynamic.ts). An item with "draft": true is never shown to visitors.
 */

export const COLLECTION_NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;
export const ITEM_ID = /^[A-Za-z0-9_-]{1,60}$/;
export const MAX_ITEMS = 1000;
/** Room for a long article. */
const MAX_ITEM_BYTES = 60_000;

export const collectionPath = (name: string) => `collections/${name}.json`;
export const isCollectionPath = (path: string) => /^collections\/[^/]+\.json$/.test(path);

export type Item = { id: string } & Record<string, unknown>;

export interface CollectionDoc {
  schema?: Schema;
  pages?: PagesConfig;
  items: Item[];
  [key: string]: unknown;
}

function structureError(v: unknown): string | null {
  if (
    typeof v !== 'object' ||
    v === null ||
    Array.isArray(v) ||
    !Array.isArray((v as { items?: unknown }).items)
  ) {
    return 'Collection must be an object with an "items" array.';
  }
  const doc = v as CollectionDoc;
  const items = doc.items as unknown[];
  if (items.length > MAX_ITEMS) return `A collection holds at most ${MAX_ITEMS} items.`;
  if (doc.schema !== undefined) {
    const err = schemaError(doc.schema);
    if (err) return err;
  }
  if (doc.pages !== undefined) {
    const err = pagesError(doc.pages);
    if (err) return err;
  }
  const seen = new Set<string>();
  for (const [i, it] of items.entries()) {
    if (typeof it !== 'object' || it === null || Array.isArray(it))
      return `Item ${i + 1} must be an object.`;
    const id = (it as { id?: unknown }).id;
    if (typeof id !== 'string' || !ITEM_ID.test(id))
      return `Item ${i + 1} needs an "id" of letters, digits, "-" or "_".`;
    if (seen.has(id)) return `Duplicate item id "${id}".`;
    seen.add(id);
    if (doc.schema) {
      const err = itemError(doc.schema, it as Record<string, unknown>);
      if (err) return `Item "${id}": ${err}`;
    }
  }
  return null;
}

/** Error message for an invalid collection file, or null. Used by check C-009. */
export function validateCollection(text: string): string | null {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return 'Collection file is not valid JSON.';
  }
  return structureError(v);
}

export function parseCollection(text: string): CollectionDoc | null {
  return validateCollection(text) ? null : (JSON.parse(text) as CollectionDoc);
}

/** What visitors may see. */
export const publicItems = (items: Item[]) => items.filter((i) => i.draft !== true);

/** Broken links between collections, by file name. */
export function refErrors(docs: Map<string, CollectionDoc>): { name: string; message: string }[] {
  const ids = new Map([...docs].map(([n, d]) => [n, new Set(d.items.map((i) => i.id))]));
  return [...docs].flatMap(([name, d]) =>
    d.schema
      ? missingRefs(d.schema, d.items, (c) => ids.get(c)).map((message) => ({ name, message }))
      : [],
  );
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

/**
 * The collection as the draft sees it (falls back to the live version), or null when there is
 * none. A broken file is an error: writing on top of it would silently drop its items.
 */
export async function readCollection(
  api: FileApi,
  siteId: string,
  name: string,
): Promise<CollectionDoc | null> {
  checkName(name);
  let text: string;
  try {
    text = td.decode(await api.readFile(siteId, collectionPath(name), 'draft'));
  } catch (e) {
    if (e instanceof CoreError && e.code === 'not_found') return null;
    throw e;
  }
  const err = validateCollection(text);
  if (err)
    throw new CoreError(
      'invalid',
      `${collectionPath(name)} is broken: ${err} Fix it with draft_write first.`,
    );
  return JSON.parse(text) as CollectionDoc;
}

export async function readItems(api: FileApi, siteId: string, name: string): Promise<Item[]> {
  return (await readCollection(api, siteId, name))?.items ?? [];
}

async function writeCollection(
  api: FileApi,
  siteId: string,
  name: string,
  doc: CollectionDoc,
): Promise<void> {
  const err = structureError(doc);
  if (err) throw new CoreError('invalid', err);
  const { schema, pages, items, ...rest } = doc;
  await api.writeDraft(siteId, [
    {
      path: collectionPath(name),
      content: te.encode(JSON.stringify({ ...rest, schema, pages, items }, null, 2) + '\n'),
    },
  ]);
}

export interface CollectionInfo {
  name: string;
  items: number;
  /** Field names and types, when the collection has a schema. */
  fields?: Record<string, string>;
  /** Address of the list page, when items have pages. */
  address?: string;
}

export async function listCollections(api: FileApi, siteId: string): Promise<CollectionInfo[]> {
  const files = (await api.listFiles(siteId, 'draft')).filter((f) => isCollectionPath(f.path));
  const named = files
    .map((f) => ({ f, name: f.path.slice('collections/'.length, -'.json'.length) }))
    .filter((x) => COLLECTION_NAME.test(x.name));
  return Promise.all(
    named.map(async ({ f, name }) => {
      const doc = parseCollection(td.decode(await api.readFile(siteId, f.path, 'draft')));
      return {
        name,
        items: doc?.items.length ?? 0,
        ...(doc?.schema
          ? {
              fields: Object.fromEntries(
                Object.entries(doc.schema.fields).map(([k, v]) => [k, v.type]),
              ),
            }
          : {}),
        ...(doc?.pages ? { address: `/${doc.pages.path}` } : {}),
      };
    }),
  );
}

/**
 * Sets (or with null removes) the field types and page settings of a collection, creating it
 * if needed. Existing items must satisfy the new schema, otherwise nothing changes.
 */
export async function defineCollection(
  api: FileApi,
  siteId: string,
  name: string,
  change: { schema?: unknown; pages?: unknown },
): Promise<CollectionDoc> {
  const doc: CollectionDoc = (await readCollection(api, siteId, name)) ?? { items: [] };
  if (change.schema !== undefined) doc.schema = (change.schema ?? undefined) as Schema | undefined;
  if (change.pages !== undefined)
    doc.pages = (change.pages ?? undefined) as PagesConfig | undefined;
  await writeCollection(api, siteId, name, doc);
  return doc;
}

function slugId(item: Record<string, unknown>, taken: Set<string>): string {
  const seed = transliterate(String(item.title ?? item.name ?? 'item')).slice(0, 40) || 'item';
  let id = seed;
  for (let n = 2; taken.has(id) || RESERVED_IDS.has(id); n++) id = `${seed}-${n}`;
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
  const doc: CollectionDoc = (await readCollection(api, siteId, name)) ?? { items: [] };
  const byId = new Map(doc.items.map((i) => [i.id, i]));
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
    if (doc.schema) {
      const err = itemError(doc.schema, item);
      if (err) throw new CoreError('invalid', `Item "${id}": ${err}`);
    }
    byId.set(id, item);
    ids.push(id);
  }
  if (byId.size > MAX_ITEMS)
    throw new CoreError('limit', `A collection holds at most ${MAX_ITEMS} items.`);
  // Links must point at something that exists now, not only at publish time.
  if (doc.schema) {
    const targets = new Map<string, Set<string>>();
    for (const f of Object.values(doc.schema.fields)) {
      if ((f.type === 'ref' || f.type === 'refs') && f.to && !targets.has(f.to)) {
        const found =
          f.to === name ? [...byId.keys()] : (await readItems(api, siteId, f.to)).map((i) => i.id);
        targets.set(f.to, new Set(found));
      }
    }
    const added = ids.map((id) => byId.get(id)!);
    const broken = missingRefs(doc.schema, added, (c) => targets.get(c));
    if (broken.length) throw new CoreError('invalid', broken[0]!);
  }
  doc.items = [...byId.values()];
  await writeCollection(api, siteId, name, doc);
  return { items: doc.items.length, ids };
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
  const doc: CollectionDoc = (await readCollection(api, siteId, name)) ?? { items: [] };
  const drop = new Set(ids as string[]);
  const before = doc.items.length;
  doc.items = doc.items.filter((i) => !drop.has(i.id));
  const removed = before - doc.items.length;
  if (removed) await writeCollection(api, siteId, name, doc);
  return { removed, items: doc.items.length };
}
