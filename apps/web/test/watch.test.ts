import type { Core } from '@eolian/core';
import { describe, expect, it } from 'vitest';
import { renderWatchEmail } from '../src/lib/watch/email';
import { watchNet } from '../src/lib/watch/net';
import { runWatch } from '../src/lib/watch/run';
import type { SendResult } from '../src/lib/waitlist/mailer';

/** Answers DNS-over-HTTPS for any name with a public address, and pages with `status`. */
const fakeFetch = (status: number, rcode = 0, home = 200) =>
  (async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    if (url.searchParams.has('name')) {
      const type = url.searchParams.get('type');
      return Response.json({
        Status: rcode,
        Answer: rcode === 0 && type === 'A' ? [{ name: 'x', type: 1, data: '93.184.215.14' }] : [],
      });
    }
    return new Response(null, { status: url.pathname === '/' ? home : status });
  }) as typeof fetch;

describe('watch network', () => {
  it('calls a link gone only for 404, 410 or a name that does not exist', async () => {
    const at = 'https://shop.example.org/x';
    expect(await watchNet([], fakeFetch(200)).link(at)).toBe('ok');
    expect(await watchNet([], fakeFetch(404)).link(at)).toBe('gone');
    expect(await watchNet([], fakeFetch(410)).link(at)).toBe('gone');
    expect(await watchNet([], fakeFetch(403)).link(at)).toBe('unknown');
    expect(await watchNet([], fakeFetch(503)).link(at)).toBe('unknown');
    expect(await watchNet([], fakeFetch(200, 3)).link(at)).toBe('gone');
    expect(await watchNet([], fakeFetch(200, 2)).link(at)).toBe('unknown');
  });

  it('does not touch private addresses', async () => {
    expect(await watchNet([], fakeFetch(404)).link('http://127.0.0.1/')).toBe('unknown');
  });

  it('doubts a 404 from a server that shows robots no page at all', async () => {
    const net = watchNet([], fakeFetch(404, 0, 404));
    expect(await net.link('https://shop.example.org/x')).toBe('unknown');
  });

  it('does not follow a redirect to an address of Eolian', async () => {
    const asked: string[] = [];
    const to = (async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      if (url.searchParams.has('name')) return fakeFetch(200)(input);
      asked.push(url.hostname);
      return new Response(null, { status: 302, headers: { location: 'https://eolian.app/x' } });
    }) as typeof fetch;
    expect(await watchNet(['eolian.app'], to).link('https://short.example.org/a')).toBe('unknown');
    expect(asked).toEqual(['short.example.org']);
  });

  it('reads when a domain ends from an answer of ordinary size', async () => {
    const rdap = (async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      if (url.searchParams.has('name')) return fakeFetch(200)(input);
      if (url.hostname === 'data.iana.org')
        return Response.json({ services: [[['org'], ['https://rdap.example.net/']]] });
      return Response.json({
        remarks: 'x'.repeat(5000),
        events: [{ eventAction: 'expiration', eventDate: '2027-01-10T00:00:00Z' }],
      });
    }) as typeof fetch;
    expect(await watchNet([], rdap).domainExpiry('www.cafe.org')).toBe(Date.UTC(2027, 0, 10));
  });
});

describe('watch letters', () => {
  const issue = { key: 'k', kind: 'form', title: 't', detail: 'd', since: 0, dismissed: false };
  const run = async (result: SendResult, quota = true) => {
    const marked: string[][] = [];
    let sends = 0;
    const core = {
      dueForWatch: async () => ['s1'],
      checkSite: async () => ({}),
      watchNews: async () => [issue],
      ownerEmail: async () => 'owner@example.com',
      getSite: async () => ({ name: 'Cafe' }),
      takeQuota: async () => quota,
      markWatchMailed: async (_: string, keys: string[]) => void marked.push(keys),
    } as unknown as Core;
    const mailer = { send: async () => (sends++, result) };
    const { mailed } = await runWatch(
      {
        core,
        net: watchNet([], fakeFetch(200)),
        mail: { mailer, dailyEmails: 80 },
        sitesDomain: 'eolian.fyi',
        siteUrl: 'https://eolian.app',
      },
      false,
    );
    return { mailed, sends, marked: marked.length };
  };

  it('sends within the daily budget, and stops writing to an address that refuses', async () => {
    expect(await run({ status: 'sent' })).toEqual({ mailed: 1, sends: 1, marked: 1 });
    expect(await run({ status: 'sent' }, false)).toEqual({ mailed: 0, sends: 0, marked: 0 });
    expect(await run({ status: 'failed', reason: 'x' })).toMatchObject({ mailed: 0, marked: 0 });
    expect(await run({ status: 'failed', reason: 'x', final: true })).toMatchObject({
      mailed: 0,
      marked: 1,
    });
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
