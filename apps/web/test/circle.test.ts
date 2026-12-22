import { describe, expect, it } from 'vitest';
import { applyMigrations, callTool, createCore, r2BlobStore, type ToolContext } from '@eolian/core';
import { handleFetch, type Env } from '../../serve/src/index';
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
  const tokenIn = (mail: { text: string }) => /\/_circle\/enter#([0-9a-f]{48})/.exec(mail.text)![1]!;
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
        (await w.call('/_circle/signin', { form: { email: `ann+${i % 1}@example.com` } })).status,
      );
    expect(statuses.filter((s) => s === 429).length).toBe(2);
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
});
