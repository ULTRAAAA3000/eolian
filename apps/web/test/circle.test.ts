import { describe, expect, it, vi } from 'vitest';
import { applyMigrations, callTool, createCore, r2BlobStore, type ToolContext } from '@eolian/core';
import { handleFetch, type Env } from '../../serve/src/index';
import { announce, ownerLook, type OwnerDeps } from '../src/lib/circle/owner';
import { handleSlot } from '../src/lib/slot/api';
import { sqliteD1 } from './support';

const enc = (s: string) => new TextEncoder().encode(s);
const page = (title: string) =>
  `<!doctype html><html lang="en"><head><title>${title}</title><meta name="description" content="d"></head><body>${title}</body></html>`;

function bucket() {
  const files = new Map<string, Uint8Array>();
  return {
    files,
    put: async (k: string, v: Uint8Array) => void files.set(k, v),
    get: async (k: string) => {
      const v = files.get(k);
      return v ? { arrayBuffer: async () => v.slice().buffer as ArrayBuffer } : null;
    },
    delete: async (k: string) => void files.delete(k),
  };
}

async function world() {
  const db = sqliteD1();
  await applyMigrations(db);
  const r2 = bucket();
  const core = createCore({ db, blobs: r2BlobStore(r2) });
  const owner = await core.upsertAccount({ googleSub: 'g', email: 'owner@example.com' });
  const site = await core.createSite({ name: 'Blue Door', accountId: owner.id });
  await core.writeDraft(site.id, [
    { path: 'index.html', content: enc(page('Home')) },
    { path: 'members/lesson.html', content: enc(page('LESSONONE')) },
  ]);
  await core.publish(site.id, { message: 'v1', author: 'user' });
  await core.setExtensionConnection(owner.id, 'circle', { sealed: 'builtin' });
  await core.circle.save(site.id, {
    groups: ['A1'],
    areas: [{ path: 'members', groups: [] }],
    requests: true,
  });
  const mails: { to: string; text: string }[] = [];
  const env: Env = {
    CMS_DB: db,
    CMS_FILES: r2,
    EMAIL: { send: async (m) => void mails.push(m) },
  };
  const host = `https://${site.slug}.eolian.fyi`;
  const jobs: Promise<unknown>[] = [];
  const ctx = { waitUntil: (p: Promise<unknown>) => void jobs.push(p) };
  let ip = 0;
  async function call(
    path: string,
    init: { form?: Record<string, string>; cookie?: string; origin?: string; ip?: string } = {},
  ) {
    const headers: Record<string, string> = { 'cf-connecting-ip': init.ip ?? `10.0.0.${++ip}` };
    if (init.cookie) headers.cookie = init.cookie;
    if (init.form) {
      headers['content-type'] = 'application/x-www-form-urlencoded';
      headers.origin = init.origin ?? host;
    }
    const res = await handleFetch(
      new Request(`${host}${path}`, {
        method: init.form ? 'POST' : 'GET',
        headers,
        body: init.form ? new URLSearchParams(init.form).toString() : undefined,
      }),
      env,
      ctx,
    );
    await Promise.all(jobs.splice(0));
    return res;
  }
  const tokenIn = (mail: { text: string }) =>
    /\/_circle\/enter#([0-9a-f]{48})/.exec(mail.text)![1]!;
  const cookieOf = (res: Response) => res.headers.get('set-cookie')!.split(';')[0]!;
  async function signIn(email: string, to = '/members/lesson') {
    const before = mails.length;
    await call('/_circle/signin', { form: { email, to } });
    expect(mails.length).toBe(before + 1);
    const res = await call('/_circle/enter', { form: { token: tokenIn(mails.at(-1)!) } });
    expect(res.status).toBe(303);
    return { res, cookie: cookieOf(res) };
  }
  return { core, db, r2, owner, site, call, mails, tokenIn, cookieOf, signIn, host };
}

describe('the members area on a site', () => {
  it('shows the sign-in page, signs a member in by link and only once', async () => {
    const w = await world();
    const locked = await w.call('/members/lesson');
    expect(locked.status).toBe(401);
    const gate = await locked.text();
    expect(gate).toContain('action="/_circle/signin"');
    expect(gate).not.toContain('LESSONONE');
    await w.core.circle.addMember(w.site.id, { email: 'ann@example.com' });

    const { res, cookie } = await w.signIn('ANN@example.com');
    expect(res.headers.get('location')).toBe('/members/lesson');
    expect(res.headers.get('set-cookie')).toMatch(/^__Host-.*Secure; HttpOnly; SameSite=Lax/);
    const open = await w.call('/members/lesson', { cookie });
    expect(open.status).toBe(200);
    expect(open.headers.get('cache-control')).toBe('private, no-store');
    expect(await open.text()).toContain('LESSONONE');
    // The link is spent.
    const again = await w.call('/_circle/enter', { form: { token: w.tokenIn(w.mails.at(-1)!) } });
    expect(again.status).toBe(410);
    // Signing out ends the session on the server, not only in the browser.
    await w.call('/_circle/signout', { form: {}, cookie });
    expect((await w.call('/members/lesson', { cookie })).status).toBe(401);
  });

  it('says the same to strangers and mails them nothing', async () => {
    const w = await world();
    await w.core.circle.addMember(w.site.id, { email: 'ann@example.com' });
    const a = await w.call('/_circle/signin', { form: { email: 'ann@example.com' } });
    const b = await w.call('/_circle/signin', { form: { email: 'eve@example.com' } });
    expect(await b.text()).toBe(await a.text());
    expect(w.mails.map((m) => m.to)).toEqual(['ann@example.com']);
  });

  it('refuses forms of other sites and limits links', async () => {
    const w = await world();
    await w.core.circle.addMember(w.site.id, { email: 'ann@example.com' });
    for (const origin of ['https://evil.eolian.fyi', 'null']) {
      const r = await w.call('/_circle/signin', { form: { email: 'ann@example.com' }, origin });
      expect(r.status).toBe(403);
    }
    const statuses = [];
    for (let i = 0; i < 7; i++)
      statuses.push(
        (await w.call('/_circle/signin', { form: { email: 'ann@example.com' }, ip: '10.9.9.9' }))
          .status,
      );
    expect(statuses.filter((s) => s === 429).length).toBe(2);
    // One stranger cannot use up the member's own links for the day.
    await w.signIn('ann@example.com');
    // Whatever is posted, no more than the limit is read.
    const big = await w.call('/_circle/signin', { form: { email: 'x'.repeat(9000) } });
    expect(big.status).toBe(400);
    // An open redirect is not possible.
    const { res } = await w.signIn('ann@example.com', '//evil.example/x').catch(async () => {
      await w.core.circle.addMember(w.site.id, { email: 'bo@example.com' });
      return w.signIn('bo@example.com', '//evil.example/x');
    });
    expect(res.headers.get('location')).toBe('/');
  });

  it('takes a request only from a proven address and lets the owner decide', async () => {
    const w = await world();
    await w.call('/_circle/request', {
      form: { email: 'new@example.com', name: 'New Person', note: 'hi', consent: 'yes' },
    });
    expect(await w.core.circle.listRequests(w.site.id)).toEqual([]);
    expect(w.mails[0]!.text).not.toContain('New Person');
    const done = await w.call('/_circle/enter', { form: { token: w.tokenIn(w.mails[0]!) } });
    expect(done.status).toBe(200);
    expect(done.headers.get('set-cookie')).toBeNull();
    expect((await w.core.circle.listRequests(w.site.id))[0]?.name).toBe('New Person');
    expect(w.mails.at(-1)!.to).toBe('owner@example.com');
  });

  it('keeps private files to their person', async () => {
    const w = await world();
    const ann = await w.core.circle.addMember(w.site.id, { email: 'ann@example.com' });
    await w.core.circle.addMember(w.site.id, { email: 'bo@example.com' });
    const file = await w.core.circle.addFile(w.site.id, ann.id, {
      name: 'ann.txt',
      content: enc('ANNS'),
    });
    const a = await w.signIn('ann@example.com');
    const b = await w.signIn('bo@example.com');
    const mine = await w.call(`/_circle/files/${file.id}`, { cookie: a.cookie });
    expect(await mine.text()).toBe('ANNS');
    expect(mine.headers.get('content-disposition')).toContain('attachment');
    expect((await w.call(`/_circle/files/${file.id}`, { cookie: b.cookie })).status).toBe(404);
    expect((await w.call(`/_circle/files/${file.id}`)).status).toBe(303);
    // The member deletes their own data.
    await w.call('/_circle/me', { form: { action: 'delete', confirm: 'yes' }, cookie: a.cookie });
    expect(await w.core.circle.memberByEmail(w.site.id, 'ann@example.com')).toBeNull();
    expect([...w.r2.files.keys()].filter((k) => k.startsWith('circle/'))).toEqual([]);
    expect((await w.call('/members/lesson', { cookie: a.cookie })).status).toBe(401);
  });

  it('ends access on its date and never accepts another site’s cookie', async () => {
    const w = await world();
    const ann = await w.core.circle.addMember(w.site.id, { email: 'ann@example.com' });
    const { cookie } = await w.signIn('ann@example.com');
    await w.core.circle.updateMember(w.site.id, ann.id, { until: Date.now() - 1000 });
    const r = await w.call('/members/lesson', { cookie });
    expect(r.status).toBe(401);
    expect(await r.text()).toContain('access ended');
    const other = await w.core.createSite({ name: 'Other', accountId: w.owner.id });
    expect(await w.core.circle.session(other.id, cookie.split('=')[1])).toBeNull();
  });

  it('keeps pages closed when the extension is removed', async () => {
    const w = await world();
    await w.core.removeExtensionConnection(w.owner.id, 'circle');
    expect((await w.call('/members/lesson')).status).toBe(401);
    expect((await w.call('/_circle/signin')).status).toBe(404);
  });

  it('books members-only times with a one-time proof, for the proven address', async () => {
    const w = await world();
    await w.core.setExtensionConnection(w.owner.id, 'slot', { sealed: 'builtin' });
    const all = Object.fromEntries(
      ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].map((d) => [d, '00:00-23:00']),
    );
    const group = (await w.core.circle.get(w.site.id))!.config.groups[0]!.id;
    const config = await w.core.saveSlotConfig(w.site.id, {
      timezone: 'Europe/Prague',
      step: 60,
      services: [{ name: 'Club hour', minutes: 60, members: group }],
      staff: [{ name: 'Jana', hours: all }],
    });
    await w.core.setSlotEnabled(w.site.id, true);
    const sent: string[] = [];
    const deps = {
      core: w.core,
      mailer: { send: async (m: { to: string }) => (sent.push(m.to), { status: 'sent' as const }) },
      mailEnabled: true,
      origin: 'https://eolian.app',
    };
    const service = config.services[0]!.id;
    const day = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
    const days = await w.core.freeTimes(w.site.id, config, {
      serviceId: service,
      from: day,
      days: 1,
    });
    const start = Object.values(days).flat()[0]!.start;
    const book = (ticket?: string) =>
      handleSlot(
        new Request(`https://eolian.app/api/slot/${w.site.slug}/book`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ service, start, name: 'Ann', email: 'eve@evil.example', ticket }),
        }),
        w.site.slug,
        'book',
        deps,
      );
    expect((await book()).status).toBe(403);
    const ann = await w.core.circle.addMember(w.site.id, { email: 'ann@example.com' });
    const { cookie } = await w.signIn('ann@example.com');
    const ticket = async () =>
      // As the widget sends it: no body and no content type.
      (
        (await (
          await handleFetch(
            new Request(`${w.host}/_circle/ticket`, {
              method: 'POST',
              headers: { cookie, origin: w.host },
            }),
            { CMS_DB: w.db, CMS_FILES: w.r2 },
          )
        ).json()) as { ticket: string }
      ).ticket;
    // Not in the group yet.
    expect((await book(await ticket())).status).toBe(403);
    await w.core.circle.updateMember(w.site.id, ann.id, { groups: [group] });
    const proof = await ticket();
    expect((await book(proof)).status).toBe(200);
    expect(sent).toEqual(['ann@example.com']);
    expect((await book(proof)).status).toBe(403);
    expect((await w.call('/_circle/ticket', { form: {} })).status).toBe(401);
  });

  it('tells only members who signed in and left mail on, once a day', async () => {
    const w = await world();
    const group = (await w.core.circle.get(w.site.id))!.config.groups[0]!.id;
    await w.core.circle.addMember(w.site.id, { email: 'ann@example.com' });
    await w.core.circle.addMember(w.site.id, { email: 'never@example.com' });
    await w.core.circle.addMember(w.site.id, { email: 'quiet@example.com', groups: [group] });
    await w.signIn('ann@example.com');
    const quiet = (await w.core.circle.memberByEmail(w.site.id, 'quiet@example.com'))!;
    await w.signIn('quiet@example.com');
    await w.core.circle.setNews(w.site.id, quiet.id, false);
    const sent: { to: string; unsubscribeUrl?: string }[] = [];
    const deps: OwnerDeps = {
      core: w.core,
      mail: { mailer: { send: async (m) => (sent.push(m), { status: 'sent' }) } },
      origin: 'https://eolian.app',
      siteUrl: `${w.host}/`,
    };
    const site = await w.core.getSite(w.site.id);
    const r = await announce(deps, site, 'members/lesson.html');
    expect(await r.started).toBe(1);
    expect(sent.map((m) => m.to)).toEqual(['ann@example.com']);
    await expect(announce(deps, site, 'members/lesson.html')).rejects.toThrow(/already/);
    await expect(announce(deps, site, 'index.html')).rejects.toThrow();
    // One press in the mail turns it off, even without an Origin header.
    const path = sent[0]!.unsubscribeUrl!.slice(w.host.length);
    // A later mail does not break the link in this one.
    const ann = (await w.core.circle.memberByEmail(w.site.id, 'ann@example.com'))!;
    expect(path).toContain(await w.core.circle.newsKey(w.site.id, ann.id));
    const res = await handleFetch(
      new Request(`${w.host}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: 'List-Unsubscribe=One-Click',
      }),
      { CMS_DB: w.db, CMS_FILES: w.r2 },
    );
    expect(res.status).toBe(200);
    expect((await w.core.circle.memberByEmail(w.site.id, 'ann@example.com'))!.news).toBe(false);
  });

  it('shows the sign-in page in a draft preview and lets the owner look', async () => {
    const w = await world();
    await w.core.writeDraft(w.site.id, [
      { path: 'members/new.html', content: enc(page('DRAFTSECRET')) },
    ]);
    const label = await w.core.previewLabel(w.site.id);
    const preview = `https://${label}.eolian.fyi`;
    const env: Env = { CMS_DB: w.db, CMS_FILES: w.r2 };
    const r = await handleFetch(new Request(`${preview}/members/new`), env);
    expect(r.status).toBe(401);
    expect(await r.text()).not.toContain('DRAFTSECRET');
    const link = await ownerLook(
      { core: w.core, mail: null, origin: '', siteUrl: `${preview}/` },
      await w.core.getSite(w.site.id),
      '/members/new',
    );
    const enter = await handleFetch(
      new Request(`${preview}/_circle/enter`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', origin: preview },
        body: `token=${link.split('#')[1]}`,
      }),
      env,
    );
    const cookie = enter.headers.get('set-cookie')!.split(';')[0]!;
    const seen = await handleFetch(
      new Request(`${preview}/members/new`, { headers: { cookie } }),
      env,
    );
    expect(await seen.text()).toContain('DRAFTSECRET');
  });

  it('lets an agent close but not open', async () => {
    const w = await world();
    const ctx: ToolContext = {
      core: w.core,
      accountId: w.owner.id,
      resolveSite: async () => w.core.getSite(w.site.id),
      urls: { live: () => w.host, circle: () => 'https://dash/x' },
    };
    const r = await callTool(ctx, 'circle_setup', { areas: [] });
    expect(r.structuredContent?.waiting).toBe(true);
    expect((await w.call('/members/lesson')).status).toBe(401);
    const got = await callTool(ctx, 'circle_get', {});
    expect(JSON.stringify(got)).not.toContain('@');
  });

  it('goes back to an address with letters of any language', async () => {
    const w = await world();
    await w.core.circle.addMember(w.site.id, { email: 'ann@example.com' });
    const { res } = await w.signIn('ann@example.com', '/уроки/první');
    expect(res.headers.get('location')).toBe(encodeURI('/уроки/první'));
  });

  it('keeps part of the mail budget for sign-in links', async () => {
    const w = await world();
    await w.core.circle.addMember(w.site.id, { email: 'ann@example.com' });
    for (let i = 0; i < 45; i++)
      await w.call('/_circle/request', { form: { email: `p${i}@example.com`, consent: 'yes' } });
    expect(w.mails.length).toBe(40);
    await w.signIn('ann@example.com');
  });

  it('sandboxes private files and keeps any name downloadable', async () => {
    const w = await world();
    const ann = await w.core.circle.addMember(w.site.id, { email: 'ann@example.com' });
    const file = await w.core.circle.addFile(w.site.id, ann.id, {
      name: `${'a'.repeat(115)}😀${'b'.repeat(20)}.txt`,
      content: enc('ANNS'),
    });
    expect(file.name).toMatch(/\.txt$/);
    const { cookie } = await w.signIn('ann@example.com');
    const r = await w.call(`/_circle/files/${file.id}`, { cookie });
    expect(r.status).toBe(200);
    expect(r.headers.get('content-security-policy')).toContain('sandbox');
  });

  it('never keeps a closed page in a shared cache', async () => {
    const w = await world();
    const kept = new Map<string, Response>();
    const cache = {
      match: async (k: Request) => kept.get(k.url)?.clone(),
      put: async (k: Request, r: Response) => void kept.set(k.url, r.clone()),
    };
    vi.stubGlobal('caches', { default: cache });
    try {
      await w.core.circle.addMember(w.site.id, { email: 'ann@example.com' });
      const { cookie } = await w.signIn('ann@example.com');
      expect((await w.call('/members/lesson', { cookie })).status).toBe(200);
      for (const r of kept.values()) expect(await r.clone().text()).not.toContain('LESSONONE');
      expect((await w.call('/members/lesson')).status).toBe(401);
      // Public pages do use the cache, so this test is about something.
      await w.call('/');
      expect(kept.size).toBe(1);
      // An open page that is closed afterwards is closed at once.
      await w.core.circle.save(w.site.id, { areas: [] });
      expect((await w.call('/members/lesson')).status).toBe(200);
      await w.core.circle.save(w.site.id, { areas: [{ path: 'members', groups: [] }] });
      expect((await w.call('/members/lesson')).status).toBe(401);
      expect((await w.call('/members/lesson', { cookie })).status).toBe(200);
      expect((await w.call('/members/lesson')).status).toBe(401);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('serves sites before its tables exist', async () => {
    const w = await world();
    for (const t of ['sites', 'members', 'tokens', 'sessions', 'requests', 'files'])
      await w.db.prepare(`DROP TABLE circle_${t}`).run();
    expect((await w.call('/')).status).toBe(200);
  });
});
