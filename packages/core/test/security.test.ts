import { describe, expect, it } from 'vitest';
import { readTar, writeTar } from '../src/archive';
import { analyzeAbuse } from '../src/checks/abuse';
import { CoreError } from '../src/errors';
import { parseHtml } from '../src/html';
import { enc, setup } from './helpers';

const LIM = { maxFiles: 500, maxFileBytes: 5_000_000, maxTotalBytes: 50_000_000 };

describe('security: unpublished storage is bounded', () => {
  it('stops an endless stream of draft writes by file count', async () => {
    const { core } = await setup();
    const site = await core.createSite({ name: 'abuse' });
    let accepted = 0;
    let refused: unknown;
    for (let batch = 0; batch < 12 && !refused; batch++) {
      const ops = Array.from({ length: 100 }, (_, i) => ({
        path: `f${batch}-${i}.txt`,
        content: enc(`${batch}-${i}`),
      }));
      try {
        await core.writeDraft(site.id, ops);
        accepted += ops.length;
      } catch (e) {
        refused = e;
      }
    }
    expect(refused).toBeInstanceOf(CoreError);
    expect(accepted).toBeLessThanOrEqual(1000);
  });

  it('stops overwrite churn that leaves unreferenced contents behind', async () => {
    const { core } = await setup();
    const site = await core.createSite({ name: 'churn' });
    let refused: unknown;
    for (let i = 0; i < 60 && !refused; i++) {
      // 4 MB of different bytes each time, always the same path.
      const content = new Uint8Array(4_000_000).fill(i % 250);
      content[0] = i;
      content[1] = i >> 8;
      try {
        await core.writeDraft(site.id, [{ path: 'big.bin', content }]);
      } catch (e) {
        refused = e;
      }
    }
    expect(refused).toBeInstanceOf(CoreError);
  });

  it('still lets a normal edit session through', async () => {
    const { core } = await setup();
    const site = await core.createSite({ name: 'fine' });
    for (let i = 0; i < 30; i++) {
      await core.writeDraft(site.id, [{ path: 'index.html', content: enc(`<p>${i}</p>`) }]);
    }
  });
});

describe('security: tar import', () => {
  it('collapses duplicate entries instead of failing the whole import (last one wins)', () => {
    const r = readTar(
      writeTar([
        { path: 'index.html', content: enc('one') },
        { path: 'index.html', content: enc('two') },
      ]),
      LIM,
    );
    expect(r.files.map((f) => f.path)).toEqual(['index.html']);
    expect(new TextDecoder().decode(r.files[0]!.content)).toBe('two');
  });

  it('ignores symlinks, absolute paths and hidden entries', () => {
    const r = readTar(
      writeTar([
        { path: '/etc/passwd', content: enc('x') },
        { path: 'a/../../b.html', content: enc('x') },
        { path: '.env', content: enc('x') },
        { path: 'ok.html', content: enc('x') },
      ]),
      LIM,
    );
    expect(r.files.map((f) => f.path)).toEqual(['ok.html']);
  });
});

describe('security: pages built to stall the checks', () => {
  // Each of these took seconds to tens of seconds when tags were matched with backtracking
  // patterns. Previews and the abuse scan run these checks on anyone's pages.
  const SIZE = 200_000;
  const fill = (unit: string) => unit.repeat(Math.ceil(SIZE / unit.length)).slice(0, SIZE);

  it('reads them in linear time', async () => {
    const units = [
      '<a ',
      '<h1 ',
      '<h1>',
      '<form ',
      '<script ',
      '<meta ',
      '<title ',
      '<link ',
      '<iframe ',
      '<head ',
      '<div>',
      '</b>',
      '<',
      'url(',
      '[',
    ];
    const started = performance.now();
    for (const unit of units) {
      const html = fill(unit);
      parseHtml(html);
      await analyzeAbuse([{ path: 'index.html', size: html.length, bytes: async () => enc(html) }]);
    }
    expect(performance.now() - started).toBeLessThan(10_000);
  }, 30_000);
});
