import { describe, expect, it } from 'vitest';
import { VaneApiError, VaneClient, type VanePost } from '../src/lib/extensions/vane/client';
import {
  barHeights,
  change,
  compact,
  groupParam,
  groupPosts,
  inGroup,
  toScheduledAt,
} from '../src/lib/extensions/vane/format';
import { vane } from '../src/lib/extensions/defs/vane';
import { ExtensionError } from '../src/lib/extensions/types';

const KEY = 'cpost_live_' + 'a'.repeat(24);
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function recorder(...answers: Response[]) {
  const calls: { url: string; init: RequestInit }[] = [];
  const f = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return answers.shift() ?? reply({ ok: true });
  }) as unknown as typeof fetch;
  return { calls, f };
}

describe('VaneClient', () => {
  it('sends the key as a bearer token to the v1 API', async () => {
    const { calls, f } = recorder(
      reply({ ok: true, key: { name: 'Eolian', mode: 'live' }, plan: 'pro', apiAccess: true }),
    );
    const me = await new VaneClient(KEY, f).me();
    expect(me).toEqual({ keyName: 'Eolian', mode: 'live', plan: 'pro', apiAccess: true });
    expect(calls[0]!.url).toBe('https://vaneapp.dev/api/v1/me');
    expect((calls[0]!.init.headers as Record<string, string>).authorization).toBe(`Bearer ${KEY}`);
  });

  it('creates a post with unix seconds and drops an empty media link', async () => {
    const { calls, f } = recorder(reply({ ok: true, groupId: 'g1', test: true }));
    const r = await new VaneClient(KEY, f).createPost({
      content: 'Hi',
      channelIds: ['c1'],
      scheduledAt: 1800000000,
      mediaUrl: '',
    });
    expect(r).toEqual({ groupId: 'g1', test: true });
    expect(calls[0]!.init.method).toBe('POST');
    expect(JSON.parse(calls[0]!.init.body as string)).toEqual({
      content: 'Hi',
      channelIds: ['c1'],
      scheduledAt: 1800000000,
    });
  });

  it('cancels by id, escaping it', async () => {
    const { calls, f } = recorder(reply({ ok: true }));
    await new VaneClient(KEY, f).cancelPost('a/b');
    expect(calls[0]!.url).toBe('https://vaneapp.dev/api/v1/posts/a%2Fb');
    expect(calls[0]!.init.method).toBe('DELETE');
  });

  it("turns Vane errors into VaneApiError with Vane's sentence, and spots a revoked key", async () => {
    const { f } = recorder(
      reply({ ok: false, error: 'Invalid API key.', code: 'invalid_api_key' }, 401),
    );
    const e = await new VaneClient(KEY, f).channels().catch((x) => x);
    expect(e).toBeInstanceOf(VaneApiError);
    expect(e.keyRejected).toBe(true);
    expect(e.message).toBe('Invalid API key.');
    const { f: f2 } = recorder(reply({ ok: false, error: 'content is required' }, 400));
    const e2 = await new VaneClient(KEY, f2).posts('upcoming').catch((x) => x);
    expect(e2.keyRejected).toBe(false);
    expect(e2.message).toBe('content is required');
  });

  it('reports an unreachable Vane in plain words', async () => {
    const f = (async () => {
      throw new Error('boom');
    }) as unknown as typeof fetch;
    const e = await new VaneClient(KEY, f).me().catch((x) => x);
    expect(e).toBeInstanceOf(VaneApiError);
    expect(e.message).toContain('did not answer');
  });
});

describe('Vane connect definition', () => {
  const cfg = vane.connect!;

  it('sends the person to the Vane consent page with state and the callback', () => {
    const url = new URL(
      cfg.authorizeUrl({
        state: 'st',
        redirectUri: 'https://dash.eolian.app/dashboard/extensions/vane/callback',
      }),
    );
    expect(url.origin + url.pathname).toBe('https://vaneapp.dev/connect/eolian');
    expect(url.searchParams.get('state')).toBe('st');
    expect(url.searchParams.get('redirect_uri')).toBe(
      'https://dash.eolian.app/dashboard/extensions/vane/callback',
    );
  });

  it('trades the code for the key', async () => {
    const { calls, f } = recorder(reply({ ok: true, key: KEY, name: 'Eolian', mode: 'live' }));
    const r = await cfg.exchange({
      code: 'vane_ec_x',
      redirectUri: 'https://dash.eolian.app/cb',
      fetch: f,
    });
    expect(r).toEqual({ secret: KEY, meta: { label: 'Live' } });
    expect(calls[0]!.url).toBe('https://vaneapp.dev/api/connect/eolian-exchange');
    expect(JSON.parse(calls[0]!.init.body as string)).toEqual({
      code: 'vane_ec_x',
      redirect_uri: 'https://dash.eolian.app/cb',
    });
  });

  it("shows Vane's reason when the code is refused", async () => {
    const { f } = recorder(
      reply({ ok: false, error: 'The code has expired. Start again from Eolian.' }, 400),
    );
    await expect(cfg.exchange({ code: 'vane_ec_x', redirectUri: 'u', fetch: f })).rejects.toThrow(
      'expired',
    );
  });

  it('verifies a pasted key by format first, then with Vane', async () => {
    await expect(cfg.verify('nonsense', { fetch })).rejects.toBeInstanceOf(ExtensionError);
    const ok = recorder(
      reply({ ok: true, key: { name: 'k', mode: 'test' }, plan: 'free', apiAccess: false }),
    );
    expect(await cfg.verify(KEY, { fetch: ok.f })).toEqual({
      secret: KEY,
      meta: { label: 'Test mode' },
    });
    const bad = recorder(
      reply({ ok: false, error: 'Invalid API key.', code: 'invalid_api_key' }, 401),
    );
    await expect(cfg.verify(KEY, { fetch: bad.f })).rejects.toThrow('does not know this key');
  });
});

describe('formatting', () => {
  it('turns a local wall-clock time and its offset into unix seconds', () => {
    // 2026-12-20 18:00 in Prague (UTC+1, offset -60) is 17:00 UTC.
    expect(toScheduledAt('2026-12-20T18:00', -60)).toBe(Date.UTC(2026, 11, 20, 17, 0) / 1000);
    // New York (UTC-5, offset 300).
    expect(toScheduledAt('2026-12-20T18:00', 300)).toBe(Date.UTC(2026, 11, 20, 23, 0) / 1000);
    expect(toScheduledAt('', 0)).toBeNull();
    expect(toScheduledAt('2026-12-20', 0)).toBeNull();
    expect(toScheduledAt('2026-12-20T18:00', 99999)).toBeNull();
  });

  it('groups per-channel rows into one card per post', () => {
    const row = (id: string, groupId: string, channelName: string): VanePost => ({
      id,
      groupId,
      channelId: id,
      channelName,
      platform: 'telegram',
      content: 'x',
      mediaUrl: null,
      scheduledAt: 1,
      status: 'scheduled',
      error: null,
      sentAt: null,
      url: null,
    });
    const g = groupPosts([row('1', 'a', 'One'), row('2', 'a', 'Two'), row('3', 'b', 'Three')]);
    expect(g).toHaveLength(2);
    expect(g[0]!.channels.map((c) => c.name)).toEqual(['One', 'Two']);
  });
});

describe('analytics and inbox', () => {
  it('reads analytics and inbox through the v1 API', async () => {
    const a = recorder(
      reply({ ok: true, days: 14, totals: {}, prev: {}, daily: [], top: [], recent: [] }),
    );
    expect((await new VaneClient(KEY, a.f).analytics(14)).days).toBe(14);
    expect(a.calls[0]!.url).toBe('https://vaneapp.dev/api/v1/analytics?days=14');
    const i = recorder(reply({ ok: true, items: [], counts: { open: 2, done: 0 } }));
    expect((await new VaneClient(KEY, i.f).inbox('open')).counts.open).toBe(2);
    expect(i.calls[0]!.url).toBe('https://vaneapp.dev/api/v1/inbox?status=open');
  });

  it('replies, marks and syncs with the right verbs and bodies', async () => {
    const r = recorder(reply({ ok: true, test: true }), reply({ ok: true }), reply({ ok: true }));
    const c = new VaneClient(KEY, r.f);
    expect(await c.inboxReply('i1', 'Thanks')).toEqual({ url: null, test: true });
    await c.inboxMark(['i1'], 'done');
    await c.inboxSync();
    expect(r.calls.map((x) => x.init.method)).toEqual(['POST', 'PATCH', 'POST']);
    expect(JSON.parse(r.calls[0]!.init.body as string)).toEqual({
      action: 'reply',
      id: 'i1',
      text: 'Thanks',
    });
    expect(JSON.parse(r.calls[1]!.init.body as string)).toEqual({ ids: ['i1'], status: 'done' });
  });

  it("shows a closed module as Vane's own sentence", async () => {
    const { f } = recorder(
      reply(
        { ok: false, code: 'module_disabled', error: 'This module is not available right now.' },
        503,
      ),
    );
    const e = await new VaneClient(KEY, f).inbox('open').catch((x) => x);
    expect(e.message).toBe('This module is not available right now.');
    expect(e.keyRejected).toBe(false);
  });

  it('computes changes, bar heights and short numbers', () => {
    expect(change(12, 10)).toEqual({ text: '+20%', up: true });
    expect(change(5, 10)).toEqual({ text: '-50%', up: false });
    expect(change(3, 0)).toEqual({ text: 'new', up: true });
    expect(change(0, 0)).toBeNull();
    expect(barHeights([0, 5, 10])).toEqual([0, 50, 100]);
    expect(barHeights([0, 0])).toEqual([0, 0]);
    expect(barHeights([1, 1000])[0]).toBe(4);
    expect(compact(null)).toBe('–');
    expect(compact(999)).toBe('999');
    expect(compact(1500)).toBe('1.5k');
    expect(compact(25000)).toBe('25k');
  });
});

describe('VaneClient in Workers', () => {
  it('calls fetch as a plain function, never as a method of the client', async () => {
    const strict = async function (this: unknown) {
      if (this !== undefined && this !== globalThis) throw new TypeError('Illegal invocation');
      return new Response(JSON.stringify({ ok: true, channels: [] }));
    } as unknown as typeof fetch;
    await expect(new VaneClient(KEY, strict).channels()).resolves.toEqual([]);
  });
});

describe('channel groups', () => {
  const group = { id: 'g1', name: 'Shop', channelIds: ['c1'] };

  it('lists, creates, changes and deletes through the v1 API', async () => {
    const r = recorder(
      reply({ ok: true, groups: [group] }),
      reply({ ok: true, group }),
      reply({ ok: true, group }),
      reply({ ok: true }),
    );
    const c = new VaneClient(KEY, r.f);
    expect(await c.groups()).toEqual([group]);
    await c.saveGroup({ name: 'Shop', channelIds: ['c1'] });
    await c.saveGroup({ id: 'g1', name: 'Shop', channelIds: ['c1'] });
    await c.deleteGroup('g1');
    expect(r.calls.map((x) => `${x.init.method} ${x.url.split('/api/v1')[1]}`)).toEqual([
      'GET /groups',
      'POST /groups',
      'PUT /groups/g1',
      'DELETE /groups/g1',
    ]);
    expect(JSON.parse(r.calls[2]!.init.body as string)).toEqual({
      name: 'Shop',
      channelIds: ['c1'],
    });
  });

  it('says "no groups here" for a Vane that does not have them yet, but not for real errors', async () => {
    const page = new Response('<!doctype html>', { status: 200 });
    expect(await new VaneClient(KEY, recorder(page).f).groups()).toBeNull();
    const revoked = recorder(reply({ ok: false, error: 'No.', code: 'invalid_api_key' }, 401));
    await expect(new VaneClient(KEY, revoked.f).groups()).rejects.toBeInstanceOf(VaneApiError);
  });

  it('asks for the numbers and replies of one group', async () => {
    const r = recorder(reply({ ok: true }), reply({ ok: true }));
    const c = new VaneClient(KEY, r.f);
    await c.analytics(7, 'g1');
    await c.inbox('done', 'g1');
    expect(r.calls.map((x) => x.url)).toEqual([
      'https://vaneapp.dev/api/v1/analytics?days=7&group=g1',
      'https://vaneapp.dev/api/v1/inbox?status=done&group=g1',
    ]);
  });

  it('matches posts to a group and accepts only id-like group values', () => {
    expect(inGroup({ channels: [{ channelId: 'c2' }, { channelId: 'c1' }] }, group)).toBe(true);
    expect(inGroup({ channels: [{ channelId: 'c2' }] }, group)).toBe(false);
    expect(groupParam(new URL('https://x/?group=ab-12'))).toBe('ab-12');
    expect(groupParam(new URL('https://x/?group=a%26b'))).toBeUndefined();
    expect(groupParam(new URL('https://x/'))).toBeUndefined();
  });
});
