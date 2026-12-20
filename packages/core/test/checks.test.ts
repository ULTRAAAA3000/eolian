import { describe, expect, it } from 'vitest';
import { hasBlockers, runChecks, validateSiteJson, type CheckFile } from '../src';
import { enc, PAGE } from './helpers';

const f = (path: string, content: string | Uint8Array): CheckFile => {
  const b = typeof content === 'string' ? enc(content) : content;
  return { path, size: b.byteLength, bytes: async () => b };
};
const codes = async (files: CheckFile[], limits?: Parameters<typeof runChecks>[1]) =>
  (await runChecks(files, limits)).map((x) => x.code).sort();

describe('publish checks', () => {
  it('passes a clean site', async () => {
    expect(
      await codes([
        f('index.html', PAGE('Hi', '<a href="about">a</a><img src="img/a.png">')),
        f('about.html', PAGE('A')),
        f('img/a.png', 'x'),
      ]),
    ).toEqual([]);
  });

  it('C-001 broken links and resources, relative and root-relative, css urls', async () => {
    const r = await runChecks([
      f(
        'index.html',
        PAGE(
          'H',
          '<a href="/gone">x</a><img src="nope.png"><a href="https://ext.com">e</a><a href="#top">t</a><a href="mailto:a@b.c">m</a><a href="pricing#x">p</a>',
        ),
      ),
      f(
        'css/s.css',
        'a{background:url("../missing.png")} b{background:url(data:image/png;base64,AA)}',
      ),
      f('pricing.html', PAGE('P')),
    ]);
    const msgs = r.filter((x) => x.code === 'C-001').map((x) => x.message);
    expect(msgs.some((m) => m.includes('/gone'))).toBe(true);
    expect(msgs.some((m) => m.includes('nope.png'))).toBe(true);
    expect(msgs.some((m) => m.includes('../missing.png'))).toBe(true);
    expect(msgs).toHaveLength(3);
  });

  it('C-002 localhost and local paths', async () => {
    expect(
      await codes([
        f(
          'index.html',
          PAGE('H', '<img src="http://localhost:3000/a.png"><a href="file:///C:/x">x</a>'),
        ),
        f('app.js', 'fetch("http://127.0.0.1:8787/api")'),
      ]),
    ).toEqual(['C-002', 'C-002', 'C-002']);
  });

  it('C-003 secrets', async () => {
    expect(
      await codes([
        f('index.html', PAGE()),
        f('config.js', 'const k="' + 'sk_' + 'live_abcdefghijklmnopqrstuvwx"'),
      ]),
    ).toEqual(['C-003']);
    expect(
      await codes([f('index.html', PAGE()), f('k.txt', '-----BEGIN RSA PRIVATE KEY-----')]),
    ).toEqual(['C-003']);
  });

  it('C-004 database files', async () => {
    expect(await codes([f('index.html', PAGE()), f('data.sqlite', new Uint8Array(10))])).toEqual([
      'C-004',
    ]);
  });

  it('C-005 / C-008 metadata warnings do not block', async () => {
    const r = await runChecks([
      f('index.html', '<html><head><meta name="robots" content="noindex"></head></html>'),
    ]);
    expect(r.map((x) => x.code).sort()).toEqual(['C-005', 'C-005', 'C-008']);
    expect(hasBlockers(r)).toBe(false);
  });

  it('C-006 heavy image warns', async () => {
    const r = await runChecks([
      f('index.html', PAGE()),
      f('big.jpg', new Uint8Array(1024 * 1024 + 1)),
    ]);
    expect(r.map((x) => x.code)).toEqual(['C-006']);
    expect(hasBlockers(r)).toBe(false);
  });

  it('C-007 external scripts, with allowlist', async () => {
    expect(
      await codes([
        f(
          'index.html',
          PAGE(
            'H',
            '<script src="https://evil.example/x.js"></script><script src="//cdn.other.io/y.js"></script>',
          ),
        ),
      ]),
    ).toEqual(['C-007', 'C-007']);
    expect(
      await codes([
        f(
          'index.html',
          PAGE(
            'H',
            '<script src="https://cdn.gladnod.com/b.js"></script><script src="app.js"></script>',
          ),
        ),
        f('app.js', '1'),
      ]),
    ).toEqual([]);
  });

  it('C-009 site.json', async () => {
    expect(validateSiteJson('{"name":"x","lang":"en-GB"}')).toBeNull();
    expect(validateSiteJson('{')).toMatch(/valid JSON/);
    expect(validateSiteJson('[]')).toMatch(/object/);
    expect(validateSiteJson('{"name":""}')).toMatch(/name/);
    expect(validateSiteJson('{"name":"x","lang":"English"}')).toMatch(/lang/);
    expect(await codes([f('index.html', PAGE()), f('site.json', '{"title":1}')])).toEqual([
      'C-009',
    ]);
  });

  it('C-010 limits', async () => {
    const limits = { maxFiles: 2, maxFileBytes: 10, maxTotalBytes: 15 };
    expect(
      await codes([f('a.html', PAGE()), f('b.html', PAGE()), f('c.html', PAGE())], limits),
    ).toContain('C-010');
    expect(await codes([f('a.txt', 'x'.repeat(11))], limits)).toContain('C-010');
  });
});
