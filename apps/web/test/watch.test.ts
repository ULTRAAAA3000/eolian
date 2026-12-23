import { describe, expect, it } from 'vitest';
import { renderWatchEmail } from '../src/lib/watch/email';
import { watchNet } from '../src/lib/watch/net';

/** Answers DNS-over-HTTPS for any name with a public address, and pages with `status`. */
const fakeFetch = (status: number, rcode = 0) =>
  (async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    if (url.searchParams.has('name')) {
      const type = url.searchParams.get('type');
      return Response.json({
        Status: rcode,
        Answer: rcode === 0 && type === 'A' ? [{ name: 'x', type: 1, data: '93.184.215.14' }] : [],
      });
    }
    return new Response(null, { status });
  }) as typeof fetch;

describe('watch network', () => {
  it('calls a link gone only for 404, 410 or a name that does not exist', async () => {
    const at = 'https://shop.example.org/x';
    expect(await watchNet(fakeFetch(200)).link(at)).toBe('ok');
    expect(await watchNet(fakeFetch(404)).link(at)).toBe('gone');
    expect(await watchNet(fakeFetch(410)).link(at)).toBe('gone');
    expect(await watchNet(fakeFetch(403)).link(at)).toBe('unknown');
    expect(await watchNet(fakeFetch(503)).link(at)).toBe('unknown');
    expect(await watchNet(fakeFetch(200, 3)).link(at)).toBe('gone');
    expect(await watchNet(fakeFetch(200, 2)).link(at)).toBe('unknown');
  });

  it('does not touch private addresses', async () => {
    expect(await watchNet(fakeFetch(404)).link('http://127.0.0.1/')).toBe('unknown');
  });
});

describe('watch email', () => {
  it('escapes what comes from the site', () => {
    const mail = renderWatchEmail({
      siteName: 'Cafe <b>',
      issues: [
        {
          key: 'link:x',
          kind: 'link',
          title: 'A link leads nowhere',
          detail: 'https://x.org/"><script> on index.html no longer opens.',
          since: 0,
          dismissed: false,
        },
      ],
      url: 'https://dash.eolian.app/dashboard/s/watch',
      siteUrl: 'https://eolian.app',
    });
    expect(mail.html).not.toContain('<script>');
    expect(mail.html).not.toContain('Cafe <b>');
    expect(mail.subject).toContain('A link leads nowhere');
  });
});
