/**
 * Typed fields of a collection. The schema lives in the collection file itself, so it is
 * versioned, previewed and rolled back together with the items it describes.
 */

export const FIELD_TYPES = [
  'text',
  'longtext',
  'markdown',
  'number',
  'boolean',
  'date',
  'url',
  'email',
  'image',
  'select',
  'list',
  'ref',
  'refs',
] as const;
export type FieldType = (typeof FIELD_TYPES)[number];

export interface Field {
  type: FieldType;
  required?: boolean;
  /** Allowed values of a "select". */
  options?: string[];
  /** Target collection of a "ref" or "refs". */
  to?: string;
  /** Human label for editing screens. */
  label?: string;
}

export interface Schema {
  fields: Record<string, Field>;
}

export const FIELD_NAME = /^[A-Za-z][A-Za-z0-9_]{0,39}$/;
/** Every item may carry these, with or without a schema. */
export const BUILTIN_FIELDS = new Set(['id', 'draft']);
const MAX_FIELDS = 40;

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

export function schemaError(v: unknown): string | null {
  if (!isObject(v) || !isObject(v.fields)) return '"schema" must be {"fields": {...}}.';
  const entries = Object.entries(v.fields);
  if (entries.length > MAX_FIELDS) return `A schema holds at most ${MAX_FIELDS} fields.`;
  for (const [name, f] of entries) {
    if (!FIELD_NAME.test(name) || BUILTIN_FIELDS.has(name))
      return `Field name "${name}" is not allowed (letters, digits, "_"; "id" and "draft" are built in).`;
    if (!isObject(f) || !FIELD_TYPES.includes(f.type as FieldType))
      return `Field "${name}" needs a "type": ${FIELD_TYPES.join(', ')}.`;
    if (
      f.type === 'select' &&
      !(
        Array.isArray(f.options) &&
        f.options.length &&
        f.options.every((o) => typeof o === 'string')
      )
    )
      return `Field "${name}" needs "options": a list of text values.`;
    if ((f.type === 'ref' || f.type === 'refs') && typeof f.to !== 'string')
      return `Field "${name}" needs "to": the name of the collection it points to.`;
  }
  return null;
}

const DATE =
  /^(\d{4})-(\d{2})-(\d{2})(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})?)?$/;

/** A real calendar date: "2026-02-30" is refused. */
export function isDate(v: string): boolean {
  const m = DATE.exec(v);
  if (!m || Number.isNaN(Date.parse(v.replace(' ', 'T')))) return false;
  const d = new Date(Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!));
  return d.getUTCMonth() === +m[2]! - 1 && d.getUTCDate() === +m[3]!;
}

/** Schemes that would run code when a value ends up in a link. */
export const isUnsafeUrl = (v: string) =>
  // eslint-disable-next-line no-control-regex
  /^(javascript|vbscript|data):/i.test(v.replace(/[\u0000- ]/g, ''));

const EMAIL = /^[^@\s<>,;]{1,64}@[^@\s<>,;]{1,255}$/;

const textList = (v: unknown): v is string[] =>
  Array.isArray(v) && v.every((x) => typeof x === 'string');

function valueError(name: string, f: Field, v: unknown): string | null {
  const bad = (what: string) => `"${name}" must be ${what}.`;
  switch (f.type) {
    case 'text':
      return typeof v === 'string' && !/\n/.test(v) ? null : bad('one line of text');
    case 'longtext':
    case 'markdown':
      return typeof v === 'string' ? null : bad('text');
    case 'number':
      return typeof v === 'number' && Number.isFinite(v) ? null : bad('a number');
    case 'boolean':
      return typeof v === 'boolean' ? null : bad('true or false');
    case 'date':
      return typeof v === 'string' && isDate(v) ? null : bad('a date like "2026-03-14"');
    case 'email':
      return typeof v === 'string' && EMAIL.test(v) ? null : bad('an email address');
    case 'url':
    case 'image':
      return typeof v === 'string' && !/\s/.test(v) && !isUnsafeUrl(v)
        ? null
        : bad('a web address or a path to a file of the site');
    case 'select':
      return typeof v === 'string' && f.options!.includes(v)
        ? null
        : bad(`one of: ${f.options!.join(', ')}`);
    case 'list':
      return textList(v) ? null : bad('a list of text values');
    case 'ref':
      return typeof v === 'string' ? null : bad(`the id of an item in "${f.to}"`);
    case 'refs':
      return textList(v) ? null : bad(`a list of ids of items in "${f.to}"`);
  }
}

const empty = (v: unknown) =>
  v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);

/** First problem of an item against a schema, or null. */
export function itemError(schema: Schema, item: Record<string, unknown>): string | null {
  for (const key of Object.keys(item)) {
    if (!BUILTIN_FIELDS.has(key) && !Object.hasOwn(schema.fields, key))
      return `"${key}" is not a field of this collection. Fields: ${Object.keys(schema.fields).join(', ')}.`;
  }
  if (item.draft !== undefined && typeof item.draft !== 'boolean')
    return '"draft" must be true or false.';
  for (const [name, f] of Object.entries(schema.fields)) {
    const v = item[name];
    if (empty(v)) {
      if (f.required) return `"${name}" is required.`;
      continue;
    }
    const err = valueError(name, f, v);
    if (err) return err;
  }
  return null;
}

/** Links from items to other collections that point at nothing. */
export function missingRefs(
  schema: Schema,
  items: Record<string, unknown>[],
  idsOf: (collection: string) => Set<string> | undefined,
): string[] {
  const out: string[] = [];
  for (const [name, f] of Object.entries(schema.fields)) {
    if (f.type !== 'ref' && f.type !== 'refs') continue;
    const known = idsOf(f.to!);
    for (const item of items) {
      const v = item[name];
      for (const id of Array.isArray(v) ? v : empty(v) ? [] : [v]) {
        if (!known?.has(String(id)))
          out.push(
            `Item "${String(item.id)}": "${name}" points to "${String(id)}", which is not in "${f.to}".`,
          );
      }
    }
  }
  return out;
}
