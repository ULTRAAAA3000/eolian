import { describe, expect, it } from 'vitest';
import {
  applyMigrations,
  callTool,
  createCore,
  MemoryBlobStore,
  parseSiteAddress,
  type ToolContext,
} from '@eolian/core';
import { handleSlot, type SlotDeps } from '../src/lib/slot/api';
import { switchBooking } from '../src/lib/slot/owner';
import type { MailMessage } from '../src/lib/waitlist/mailer';
import { sqliteD1 } from './support';

const ORIGIN = 'https://eolian.test';
const HOURS = Object.fromEntries(
  ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].map((d) => [d, '09:00-17:00']),
);

async function world() {
  const db = sqliteD1();
  await applyMigrations(db);
  const clock = { now: Date.parse('2027-03-01T06:00:00Z') };
  let n = 0;
  const core = createCore({
    db,
    blobs: new MemoryBlobStore(),
    runtime: { now: () => clock.now, id: (p) => `${p}_${(++n).toString(16).padStart(10, '0')}` },
  });
  const owner = await core.upsertAccount({ googleSub: 'g', email: 'owner@example.com' });
  const sent: MailMessage[] = [];
  const deps: SlotDeps = {
    core,
    mailer: { send: async (m) => (sent.push(m), { status: 'sent' }) },
    mailEnabled: true,
    origin: ORIGIN,
    now: () => clock.now,
    filesBase: (slug) => `https://${slug}.sites.test/`,
  };
  const ctx = (accountId?: string): ToolContext => ({
    core,
    accountId,
    resolveSite: async (ref) => {
      const mine = accountId ? await core.listSitesForAccount(accountId) : [];
      return mine.find((s) => !ref || s.id === ref) ?? { error: 'No such site.' };
    },
    urls: {
      live: (s) => `https://${s.slug}.sites.test/`,
      form: (s, f) => `${ORIGIN}/f/${s.slug}/${f}`,
      booking: (s) => ({ page: `${ORIGIN}/book/${s.slug}`, settings: `${ORIGIN}/s/${s.id}` }),
    },
  });
  return { core, deps, owner, sent, clock, ctx };
}

const connect = (w: Awaited<ReturnType<typeof world>>, url = 'www.blue-door.example/') =>
  w.core.connectSite({ url, name: 'Blue Door', accountId: w.owner.id });

describe('a site hosted elsewhere', () => {
  it('keeps one record per address and refuses what is not a website', async () => {
    const w = await world();
    const site = await connect(w);
    expect(site.externalUrl).toBe('https://www.blue-door.example/');
    expect(site.status).toBe('claimed');
    expect((await connect(w, 'https://WWW.blue-door.example#x')).id).toBe(site.id);
    for (const bad of [
      '',
      'localhost',
      'http://127.0.0.1/',
      'http://[::1]/',
      'ftp://a.example',
      'https://user:pass@a.example',
      'javascript://a.example/%0aalert(1)',
    ])
      await expect(connect(w, bad), bad).rejects.toThrow(/address/);
  });

  it('counts toward the site limit and has no files', async () => {
    const w = await world();
    const site = await connect(w);
    await expect(
      w.core.writeDraft(site.id, [{ path: 'index.html', content: new Uint8Array([1]) }]),
    ).rejects.toThrow(/hosted elsewhere/);
    for (let i = 0; i < 4; i++) await connect(w, `s${i}.example`);
    await expect(connect(w, 'one-more.example')).rejects.toThrow(/sites/);
  });

  it('takes bookings from its own pages and notes where the form loaded', async () => {
    const w = await world();
    const site = await connect(w);
    await w.core.setExtensionConnection(w.owner.id, 'slot', { sealed: 'builtin' });
    await w.core.saveSlotConfig(site.id, {
      timezone: 'Europe/Prague',
      services: [{ name: 'Haircut', minutes: 60 }],
      staff: [{ name: 'Jana', hours: HOURS }],
    });
    await switchBooking(w.core, ORIGIN, site, true);
    const get = (origin: string) =>
      handleSlot(
        new Request(`${ORIGIN}/api/slot/${site.slug}/`, { headers: { origin } }),
        site.slug,
        '',
        w.deps,
      );
    expect((await get('https://somebody-else.example')).status).toBe(200);
    expect((await w.core.getSite(site.id)).externalSeenAt).toBeNull();
    const res = await get('https://blue-door.example');
    expect(res.status).toBe(200);
    expect(res.headers.get('access-control-allow-origin')).toBe('*');
    expect((await w.core.getSite(site.id)).externalSeenAt).toBe(w.clock.now);
  });

  it('is set up by the agent, who gets the code with its script', async () => {
    const w = await world();
    const ctx = w.ctx(w.owner.id);
    const made = await callTool(ctx, 'site_connect', {
      url: 'blue-door.example',
      name: 'Blue Door',
    });
    expect(made.isError).toBeFalsy();
    await w.core.setExtensionConnection(w.owner.id, 'slot', { sealed: 'builtin' });
    const got = await callTool(ctx, 'booking_get', {});
    const snippet = got.structuredContent!.snippet as string;
    expect(snippet).toContain('data-eolian-booking=');
    expect(snippet).toContain(
      `<script src="${ORIGIN}/slot/widget.js" charset="utf-8" defer></script>`,
    );
    expect(got.content[0].text).not.toContain('no script tag needed');
    const form = await callTool(ctx, 'form_snippet', { name: 'contact' });
    expect(form.content[0].text).toContain(`${ORIGIN}/f/`);
    const write = await callTool(ctx, 'draft_write', {
      files: [{ path: 'index.html', content: '<p>x</p>' }],
    });
    expect(write.isError).toBe(true);
    const anonymous = await callTool(w.ctx(), 'site_connect', { url: 'a.example', name: 'A' });
    expect(anonymous.isError).toBe(true);
  });

  it('puts a site claiming a known brand in front of a person, and can be reported', async () => {
    const w = await world();
    await connect(w);
    expect(await w.core.moderation.listFlags()).toEqual([]);
    const bad = await w.core.connectSite({
      url: 'https://paypal-help.example',
      name: 'PayPal support',
      accountId: w.owner.id,
    });
    const flags = await w.core.moderation.listFlags();
    expect(flags.map((f) => f.siteId)).toEqual([bad.id]);
    expect((await w.core.siteForExternalHost('www.paypal-help.example'))?.id).toBe(bad.id);
    expect(await w.core.siteForExternalHost('help.example')).toBeNull();
    expect(parseSiteAddress(`${ORIGIN}/book/${bad.slug}`, 'eolian.fyi')).toEqual({
      slug: bad.slug,
    });
  });
});
