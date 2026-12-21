import { describe, expect, it } from 'vitest';
import { diagnose } from '../src';
import { allowsHome } from '../src/robots';
import { healthyWorld, makeFetch, NOW, type World } from './mock';

const run = (w: World) => diagnose('example.com', { fetch: makeFetch(w), now: () => NOW });
const statuses = async (w: World) =>
  Object.fromEntries((await run(w)).findings.map((f) => [f.ruleId, f.status]));

describe('AI readiness', () => {
  it('passes on a site that is set up for AI', async () => {
    const s = await statuses(healthyWorld());
    for (const id of ['D-011', 'D-012', 'D-013', 'D-014', 'D-015']) expect(s[id]).toBe('passed');
  });

  it('warns about blocked assistants, missing files and script-only pages', async () => {
    const w = healthyWorld();
    w.markdown = false;
    w.sites['https://example.com/robots.txt']!.body = 'User-agent: PerplexityBot\nDisallow: /';
    delete w.sites['https://example.com/llms.txt'];
    w.sites['https://example.com/'] = {
      body: '<html><head><title>App</title></head><body><div id="root"></div><script src="a.js"></script></body></html>',
    };
    const s = await statuses(w);
    expect(s['D-011']).toBe('warning');
    expect(s['D-012']).toBe('skipped'); // the request itself failed: not the same as "missing"
    expect(s['D-013']).toBe('warning');
    expect(s['D-014']).toBe('warning');
    expect(s['D-015']).toBe('warning');
  });

  it('does not mistake an HTML fallback page for llms.txt', async () => {
    const w = healthyWorld();
    w.sites['https://example.com/llms.txt'] = { body: '<!doctype html><p>app' };
    expect((await statuses(w))['D-012']).toBe('warning');
  });

  it('reads robots.txt groups', () => {
    expect(allowsHome('User-agent: *\nDisallow: /', 'ClaudeBot')).toBe(false);
    expect(
      allowsHome('User-agent: *\nDisallow: /\n\nUser-agent: ClaudeBot\nAllow: /', 'ClaudeBot'),
    ).toBe(true);
    expect(allowsHome('User-agent: a\nUser-agent: ClaudeBot\nDisallow: /', 'claudebot')).toBe(
      false,
    );
    expect(allowsHome('User-agent: *\nDisallow: /admin\nDisallow:', 'ClaudeBot')).toBe(true);
  });
});
