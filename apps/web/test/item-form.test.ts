import { describe, expect, it } from 'vitest';
import { formFields, itemFromForm } from '../src/lib/cms/item-form';

const form = (entries: [string, string][]) => {
  const f = new FormData();
  for (const [k, v] of entries) f.append(k, v);
  return f;
};

describe('collection item form', () => {
  it('turns inputs into typed values and keeps what it does not show', () => {
    const fields = formFields({
      items: [],
      schema: {
        fields: {
          title: { type: 'text' },
          price: { type: 'number' },
          tags: { type: 'list' },
          vegan: { type: 'boolean' },
          note: { type: 'longtext' },
        },
      },
    });
    const item = itemFromForm(
      fields,
      { id: 'bun', title: 'Old', note: 'gone', extra: 1, draft: true },
      form([
        ['f.title', ' Bun '],
        ['f.price', '2,50'],
        ['f.tags', 'sweet, , warm'],
        ['f.note', ''],
      ]),
    );
    expect(item).toEqual({
      id: 'bun',
      title: 'Bun',
      price: 2.5,
      tags: ['sweet', 'warm'],
      vegan: false,
      extra: 1,
    });
  });

  it('guesses inputs for a collection without types', () => {
    expect(formFields({ items: [{ id: 'a', name: 'Tea', price: 3, photo: '/t.png' }] })).toEqual([
      ['name', { type: 'text' }],
      ['price', { type: 'number' }],
      ['photo', { type: 'image' }],
    ]);
  });
});
