import type { CollectionDoc, Field, Item } from '@eolian/core';

/**
 * The edit form of one collection item: which inputs to show, and the item a submitted form
 * means. Collections without field types get inputs for the plain values they already hold.
 */

const LONG = 120;

export function formFields(doc: CollectionDoc): [string, Field][] {
  if (doc.schema) return Object.entries(doc.schema.fields);
  const fields = new Map<string, Field>();
  for (const item of doc.items) {
    for (const [name, v] of Object.entries(item)) {
      if (name === 'id' || name === 'draft') continue;
      const type =
        typeof v === 'number'
          ? 'number'
          : typeof v === 'boolean'
            ? 'boolean'
            : typeof v === 'string'
              ? v.includes('\n') || v.length > LONG
                ? 'longtext'
                : name === 'image' || name === 'photo'
                  ? 'image'
                  : 'text'
              : null;
      if (!type) continue;
      const seen = fields.get(name)?.type;
      // Items that disagree about a value are edited as text, so nothing is lost.
      const merged =
        !seen || seen === type ? type : [seen, type].includes('longtext') ? 'longtext' : 'text';
      fields.set(name, { type: merged });
    }
  }
  if (!fields.size) fields.set('title', { type: 'text' });
  return [...fields];
}

export const fieldLabel = (name: string, f: Field) =>
  f.label ?? name.charAt(0).toUpperCase() + name.slice(1).replace(/_/g, ' ');

/**
 * The item after the form is applied to it. Values the form does not show are kept; a field left
 * empty is removed.
 */
export function itemFromForm(
  fields: [string, Field][],
  existing: Item | undefined,
  form: FormData,
): Record<string, unknown> {
  const item: Record<string, unknown> = { ...existing };
  const text = (name: string) =>
    String(form.get(`f.${name}`) ?? '')
      .replace(/\r\n/g, '\n')
      .trim();
  for (const [name, f] of fields) {
    let value: unknown = text(name);
    if (f.type === 'boolean') value = form.get(`f.${name}`) !== null;
    else if (f.type === 'number')
      value = value === '' ? '' : Number(String(value).replace(',', '.'));
    else if (f.type === 'list')
      value = String(value)
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean);
    else if (f.type === 'refs') value = form.getAll(`f.${name}`).map(String);
    if (value === '' || (Array.isArray(value) && value.length === 0)) delete item[name];
    else item[name] = value;
  }
  if (form.get('hidden') !== null) item.draft = true;
  else delete item.draft;
  return item;
}

const str = (v: unknown) => (typeof v === 'string' ? v : '');

/** What a card of the item shows. */
export function itemCard(item: Item) {
  return {
    title: str(item.title) || str(item.name) || str(item.question) || item.id,
    image: str(item.image) || str(item.photo),
    note: [str(item.date), typeof item.price === 'number' ? String(item.price) : str(item.price)]
      .filter(Boolean)
      .join(' · '),
    text: str(item.summary) || str(item.description) || str(item.body) || str(item.answer),
    hidden: item.draft === true,
  };
}
