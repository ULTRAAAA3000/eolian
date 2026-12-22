import { describe, expect, it } from 'vitest';
import {
  applyRegionEdits,
  applyStyles,
  askModels,
  askPrompt,
  cleanRules,
  markRegions,
  swapElements,
  type AskInput,
  type Model,
} from '../src';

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
    const once = applyStyles(page, [{ target: '#cta', set: { 'font-size': '20px' } }]).html;
    const twice = applyStyles(once, [
      { target: '#cta', set: { color: '#111' } },
      { target: '#cta', phone: true, set: { width: '100%' } },
    ]).html;
    expect(twice.match(/data-eolian-touch/g)).toHaveLength(1);
    expect(twice).toContain('#cta { color: #111 !important; }');
    expect(twice).toContain('@media (min-width: 641px) {\n  #cta { font-size: 20px !important; }');
    expect(twice).toContain('@media (max-width: 640px) {\n  #cta { width: 100% !important; }');
    expect(twice.indexOf('</style>')).toBeLessThan(twice.indexOf('</head>'));
    const cleared = applyStyles(twice, [
      { target: '#cta', set: { color: null, 'font-size': null } },
      { target: '#cta', phone: true, set: { width: null } },
    ]).html;
    expect(cleared).toBe(page);
  });

  const blocks =
    '<html><head></head><body><section>A</section><section class="b">B</section></body></html>';
  const second = '[data-eol-at="4"]';

  it('names what it styles, once, and tells the page the name', () => {
    const first = applyStyles(blocks, [{ target: second, set: { color: 'red' } }]);
    expect(first.anchors).toEqual({ [second]: '[data-eolian="1"]' });
    expect(first.html).toContain('<section class="b" data-eolian="1">B</section>');
    expect(first.html).toContain('[data-eolian="1"] { color: red !important; }');
    // The number of an element does not change when the style block appears.
    const next = applyStyles(first.html, [{ target: second, set: { opacity: '0.5' } }]).html;
    expect(next).toContain('[data-eolian="1"] { color: red !important; opacity: 0.5 !important; }');
    expect(next.match(/ data-eolian="/g)).toHaveLength(1);
  });

  it('takes over positional rules of older pages', () => {
    const old = blocks.replace(
      '</head>',
      '<style data-eolian-touch>\nbody > section:nth-of-type(2) { color: red !important; }\n</style>\n</head>',
    );
    const { html } = applyStyles(old, [{ target: second, set: { opacity: '0.5' } }]);
    expect(html).toContain('[data-eolian="1"] { color: red !important; opacity: 0.5 !important; }');
    expect(html).not.toContain('nth-of-type');
  });

  it('refuses an element that is not there, and never stores frame numbers', () => {
    expect(() =>
      applyStyles(blocks, [{ target: '[data-eol-at="99"]', set: { color: 'red' } }]),
    ).toThrow('Reload');
    const made = applyStyles(blocks, [
      { target: 'body > div:nth-of-type(3)', set: { color: 'red' } },
    ]);
    expect(made.html).toContain('body > div:nth-of-type(3) { color: red');
  });

  it('leaves nothing of the editing frame in edited text', () => {
    const src = '<body><p>One <b>two</b></p></body>';
    expect(markRegions(src)).toContain('<b data-eol-at="2">');
    const typed = 'One <b data-eol-at="2" data-eolian="7">2</b>';
    expect(applyRegionEdits(src, [{ id: 0, html: typed }])).toBe(
      '<body><p>One <b data-eolian="7">2</b></p></body>',
    );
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

  it('speaks to models in short ids and forgives their habits', async () => {
    expect(askPrompt(input).user).toContain('Selected: e1');
    expect(askPrompt(input).user).not.toContain('#cta');
    const r = await askModels(
      [
        model(
          'm',
          '{"rules":[{"el":"e1","set":{"background":"#fff !important","font-size":"18px"}}]}',
        ),
      ],
      input,
    );
    expect(r).toMatchObject({
      rules: [{ target: '#cta', set: { 'background-color': '#fff', 'font-size': '18px' } }],
    });
  });

  it('ignores elements the model was not shown', async () => {
    const r = await askModels(
      [model('m', '{"rules":[{"target":"#other","set":{"color":"red"}}],"cannot":"No."}')],
      input,
    );
    expect(r).toEqual({ ok: false, reason: 'cannot', message: 'No.', failures: [] });
  });

  it('tells why each model did not help', async () => {
    const broken = {
      id: '@cf/x/gone',
      complete: async () => {
        throw new Error('410: model retired');
      },
    };
    const r = await askModels([broken, model('b', 'sorry')], input);
    expect(r).toMatchObject({
      reason: 'unavailable',
      failures: ['gone: 410: model retired', 'b: answer was not readable'],
    });
  });

  it('says so when nobody answers', async () => {
    const r = await askModels([], input);
    expect(r).toMatchObject({ ok: false, reason: 'unavailable' });
  });
});

describe('Moving blocks', () => {
  const src =
    '<body>\n  <h1>A <i>a</i></h1>\n  <p id="x">B</p>\n  <script>1</script>\n  <p>C</p>\n</body>';

  it('swaps two neighbours and leaves the rest untouched', () => {
    const near = swapElements(src, '#x', '[data-eol-at="1"]');
    expect(near.html).toBe(
      src.replace(
        '<h1>A <i>a</i></h1>\n  <p id="x">B</p>',
        '<p id="x">B</p>\n  <h1>A <i>a</i></h1>',
      ),
    );
    // body, #x, h1, i, script, p
    expect(near.order).toEqual([0, 3, 1, 2, 4, 5]);
    const far = swapElements(src, '[data-eol-at="1"]', '[data-eol-at="5"]');
    expect(far.html.replace(/\s+/g, '')).toBe(
      '<body><p>C</p><pid="x">B</p><script>1</script><h1>A<i>a</i></h1></body>',
    );
    expect(far.order).toEqual([0, 5, 3, 4, 1, 2]);
  });

  it('refuses what is not in the source or not side by side', () => {
    expect(() => swapElements(src, 'body > div:nth-of-type(1)', '#x')).toThrow('script');
    expect(() => swapElements(src, '[data-eol-at="2"]', '#x')).toThrow('neighbours');
  });
});
