import { afterEach, describe, expect, it, vi } from 'vitest';
import { diagnose } from '../src';
import { healthyWorld, makeFetch, NOW } from './mock';

afterEach(() => vi.unstubAllGlobals());

/** Mimics the Workers runtime: global fetch throws "Illegal invocation" when called as a method. */
function workersLikeFetch(inner: typeof fetch): typeof fetch {
  return function (this: unknown, input: RequestInfo | URL, init?: RequestInit) {
    if (this !== undefined && this !== globalThis) {
      throw new TypeError('Illegal invocation: function called with incorrect `this` reference.');
    }
    return inner(input, init);
  } as typeof fetch;
}

describe('runtime compatibility', () => {
  it('works with the default global fetch under Workers `this` rules', async () => {
    const world = healthyWorld();
    vi.stubGlobal('fetch', workersLikeFetch(makeFetch(world)));
    const report = await diagnose('example.com', { now: () => NOW });
    expect(report.grade).not.toBe('unknown');
    expect(report.score).toBeGreaterThan(80);
  });

  it('works when an injected fetch enforces the same rule', async () => {
    const world = healthyWorld();
    const report = await diagnose('example.com', {
      fetch: workersLikeFetch(makeFetch(world)),
      now: () => NOW,
    });
    expect(report.grade).not.toBe('unknown');
  });
});

describe('inconclusive scans', () => {
  it('reports "unknown" instead of a score when nothing could be observed', async () => {
    const down = (async () => {
      throw new TypeError('network down');
    }) as typeof fetch;
    const report = await diagnose('example.com', { fetch: down, now: () => NOW });
    expect(report.grade).toBe('unknown');
    expect(report.notice).toBeTruthy();
    expect(report.summary.failed).toBe(0);
    expect(report.findings.every((f) => f.status === 'skipped')).toBe(true);
  });
});
