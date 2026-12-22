import { RenderBusy, type Download } from '@eolian/core';
import { describe, expect, it } from 'vitest';
import { guardedDownload } from '../src/lib/transplant/net';
import { browserRender } from '../src/lib/transplant/render';

// Responses are made anew each time: a cloned body would hang on cancel.
const answers = (map: Record<string, () => Response>) => {
  const asked: string[] = [];
  const fetchImpl = (async (input: RequestInfo | URL) => {
    asked.push(String(input));
    return map[String(input)]?.() ?? new Response('no', { status: 404 });
  }) as typeof fetch;
  return { asked, fetchImpl };
};

const resolve = async (host: string) =>
  host === 'inside.example'
    ? ['10.0.0.5']
    : host === 'meta.example'
      ? ['169.254.169.254']
      : ['93.184.216.34'];

const to = (location: string) => () => new Response(null, { status: 302, headers: { location } });

describe('requests to the old site', () => {
  const cases = [
    'https://inside.example/',
    'https://meta.example/latest',
    'http://127.0.0.1/',
    'https://dash.eolian.app/dashboard',
    'https://victim-x1.eolian.fyi/',
  ];

  it('never reaches private addresses or Eolian itself, directly or by redirect', async () => {
    for (const bad of cases) {
      const { asked, fetchImpl } = answers({ 'https://ok.example/': to(bad) });
      const download = guardedDownload({ ownHosts: [], fetchImpl, resolve });
      await expect(download(new URL(bad), 1000), bad).rejects.toThrow();
      await expect(download(new URL('https://ok.example/'), 1000), bad).rejects.toThrow();
      expect(asked).toEqual(['https://ok.example/']);
    }
  });

  it('follows ordinary redirects, and stops at the size and hop limits', async () => {
    const { fetchImpl } = answers({
      'https://ok.example/': to('/home'),
      'https://ok.example/home': () =>
        new Response('hello', {
          headers: { 'content-type': 'text/html' },
        }),
      'https://loop.example/': to('https://loop.example/'),
    });
    const download = guardedDownload({ ownHosts: [], fetchImpl, resolve });
    const got = await download(new URL('https://ok.example/'), 100);
    expect(got.url.pathname).toBe('/home');
    expect(new TextDecoder().decode(got.bytes)).toBe('hello');
    await expect(download(new URL('https://ok.example/'), 2)).rejects.toThrow(/too large/);
    await expect(download(new URL('https://loop.example/'), 100)).rejects.toThrow(/too many/);
  });
});

describe('the browser answer', () => {
  const plain: Download = async () => ({
    url: new URL('https://ok.example/plain'),
    status: 200,
    contentType: 'text/html',
    bytes: new TextEncoder().encode('<p>source</p>'),
  });
  const render = (body: unknown, status = 200) =>
    browserRender(
      {
        quickAction: async () =>
          new Response(JSON.stringify(body), {
            status,
            headers: { 'content-type': 'application/json' },
          }),
      },
      plain,
    )(new URL('https://ok.example/a'));

  it('reports where the browser ended up', async () => {
    const ready = '<meta name="transplant-ready" content="https://ok.example/a/">';
    const stayed = await render({ success: true, result: ready });
    expect(stayed.finalUrl.href).toBe('https://ok.example/a/');
    const served = await render({
      success: true,
      result: ready,
      meta: { finalUrl: 'https://bank.example/' },
    });
    expect(served.finalUrl.hostname).toBe('bank.example');
    const left = await render({
      success: true,
      result: '<meta name="transplant-ready" content="https://bank.example/">',
      meta: { finalUrl: 'https://ok.example/a', status: 200 },
    });
    expect(left.finalUrl.hostname).toBe('bank.example');
  });

  it('uses the plain source when it cannot tell whose page the browser shows', async () => {
    const got = await render({ success: true, result: '<p>bank</p>' });
    expect(got).toMatchObject({ html: '<p>source</p>', status: 200 });
    expect(got.finalUrl.href).toBe('https://ok.example/plain');
  });

  it('says "later" when the browser is busy', async () => {
    await expect(render({}, 429)).rejects.toBeInstanceOf(RenderBusy);
  });
});
