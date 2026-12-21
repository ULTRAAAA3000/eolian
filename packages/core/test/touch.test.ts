import { describe, expect, it } from 'vitest';
import { applyStyles, askModels, cleanRules, type AskInput, type Model } from '../src';

const page =
  '<!doctype html><html><head><title>A</title></head><body><a id="cta">Go</a></body></html>';

describe('Touch rules', () => {
  it('keeps safe values and drops anything that could escape or load', () => {
    const { rules, rejected } = cleanRules([
      {
        target: '#cta',
        set: {
          'font-size': '20px',
          color: 'red; } body { display: none',
          'background-color': 'url(https://x.test/a)',
          content: '"x"',
          width: 'calc(100% - 2rem)',
        },
      },
      { target: 'a, body', set: { color: 'red' } },
    ]);
    expect(rules).toEqual([
      { target: '#cta', set: { 'font-size': '20px', width: 'calc(100% - 2rem)' } },
    ]);
    expect(rejected).toEqual(['color', 'background-color', 'content', 'unknown element']);
  });
});

describe('Touch styles', () => {
  it('writes one block, merges later edits and removes it when empty', () => {
    const once = applyStyles(page, [{ target: '#cta', set: { 'font-size': '20px' } }]);
    const twice = applyStyles(once, [
      { target: '#cta', set: { color: '#111' } },
      { target: 'body > a:nth-of-type(1)', phone: true, set: { width: '100%' } },
    ]);
    expect(twice.match(/data-eolian-touch/g)).toHaveLength(1);
    expect(twice).toContain('#cta { font-size: 20px !important; color: #111 !important; }');
    expect(twice).toContain('@media (max-width: 640px) {\n  body > a:nth-of-type(1)');
    expect(twice.indexOf('</style>')).toBeLessThan(twice.indexOf('</head>'));
    const cleared = applyStyles(twice, [
      { target: '#cta', set: { color: null, 'font-size': null } },
      { target: 'body > a:nth-of-type(1)', phone: true, set: { width: null } },
    ]);
    expect(cleared).toBe(page);
  });
});

describe('Ask for this', () => {
  const input: AskInput = {
    wish: 'make the button bigger',
    target: '#cta',
    elements: [{ target: '#cta', tag: 'a', text: 'Go', styles: { 'font-size': '14px' } }],
    viewport: 1024,
  };
  const model = (id: string, answer: string | Error): Model => ({
    id,
    complete: async () => {
      if (answer instanceof Error) throw answer;
      return answer;
    },
  });

  it('falls through a model that is out of quota or talks nonsense', async () => {
    const good =
      'Sure!\n```json\n{"rules":[{"target":"#cta","set":{"font-size":"18px"}}],"summary":"Bigger."}\n```';
    const r = await askModels(
      [model('free-a', new Error('quota')), model('free-b', 'no idea'), model('paid', good)],
      input,
    );
    expect(r).toMatchObject({ ok: true, model: 'paid', summary: 'Bigger.' });
  });

  it('ignores elements the model was not shown', async () => {
    const r = await askModels(
      [model('m', '{"rules":[{"target":"#other","set":{"color":"red"}}],"cannot":"No."}')],
      input,
    );
    expect(r).toEqual({ ok: false, reason: 'cannot', message: 'No.' });
  });

  it('says so when nobody answers', async () => {
    const r = await askModels([], input);
    expect(r).toMatchObject({ ok: false, reason: 'unavailable' });
  });
});
