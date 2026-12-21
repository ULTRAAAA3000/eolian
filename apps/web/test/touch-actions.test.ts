import { describe, expect, it } from 'vitest';
import { ASKS_PER_ACCOUNT, touchAsk } from '../src/lib/touch/actions';
import { touchDocument } from '../src/lib/touch/frame';

const form = () => {
  const f = new FormData();
  f.set('wish', 'bigger');
  f.set(
    'context',
    JSON.stringify({ target: '#a', elements: [{ target: '#a', tag: 'a', styles: {} }] }),
  );
  return f;
};
const model = {
  id: 'm',
  complete: async () => '{"rules":[{"target":"#a","set":{"font-size":"20px"}}],"summary":"ok"}',
};

describe('Ask action', () => {
  it('answers with rules until the daily cap, then says so', async () => {
    const data = new Map<string, string>();
    const counter = {
      get: async (k: string) => data.get(k) ?? null,
      put: async (k: string, v: string) => void data.set(k, v),
    };
    const first = await (await touchAsk([model], counter, 'acc', form())).json();
    expect(first).toMatchObject({ ok: true, summary: 'ok' });
    for (let i = 1; i < ASKS_PER_ACCOUNT; i++) await touchAsk([model], counter, 'acc', form());
    const over = await (await touchAsk([model], counter, 'acc', form())).json();
    expect(over).toMatchObject({ ok: false });
  });
});

describe('Design mode script', () => {
  it('goes first in the head, ahead of the text editor', () => {
    const page = touchDocument('<!doctype html><html><head><title>t</title></head></html>');
    expect(page.indexOf('<script>')).toBeLessThan(page.indexOf('<title>'));
    // The script must not be able to end its own tag early.
    expect(page.split('</script>')).toHaveLength(2);
  });
});
