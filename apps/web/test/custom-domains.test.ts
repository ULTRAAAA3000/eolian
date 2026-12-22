import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryBlobStore, applyMigrations, createCore } from '@eolian/core';
import { checkDomain, releaseHostname } from '../src/lib/cms/domains';
import { sqliteD1 } from './support';

const saas = { token: 't', zoneId: 'z', target: 'domains.eolian.fyi' };
const ok = (result: unknown) => new Response(JSON.stringify({ success: true, result }));
const fail = (message: string) =>
  new Response(JSON.stringify({ success: false, errors: [{ message }] }), { status: 409 });

async function world() {
  const db = sqliteD1();
  await applyMigrations(db);
  const core = createCore({ db, blobs: new MemoryBlobStore() });
  const site = await core.createSite({ name: 'Cafe' });
  const d = await core.addDomain(site.id, 'www.cafe-shop.com');
  const calls: string[] = [];
  const api = (answer: (call: string) => Response) =>
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      const call = `${init.method} ${url.split('/zones/z')[1]}`;
      calls.push(call);
      return answer(call);
    });
  const proof = async () => [`eolian-verify=${d.token}`];
  return { core, site, d, calls, api, proof };
}

const HOST = { id: 'cf1', hostname: 'www.cafe-shop.com', status: 'active' };
const ACTIVE = { ...HOST, ssl: { status: 'active' } };

afterEach(() => vi.unstubAllGlobals());

describe('connecting a domain', () => {
  it('asks Cloudflare for a certificate only after the TXT proof', async () => {
    const { core, site, d, calls, api, proof } = await world();
    api(() => ok(ACTIVE));
    const lookup = async () => [];
    expect(await checkDomain({ core, saas, lookup }, site.id, d.hostname)).toContain('TXT');
    expect(calls).toEqual([]);
    expect(await checkDomain({ core, saas, lookup: proof }, site.id, d.hostname)).toBeNull();
    expect(calls).toEqual(['POST /custom_hostnames']);
    expect(await core.siteIdForHostname(d.hostname)).toBe(site.id);
  });

  it('takes over a hostname the zone already has, and keeps it off the delete queue', async () => {
    const { core, site, d, calls, api, proof } = await world();
    api((call) => {
      if (call.startsWith('POST') || call.startsWith('DELETE')) return fail('Duplicate.');
      return ok([ACTIVE]);
    });
    await releaseHostname(core, saas, 'cf1'); // Cloudflare refused: stays queued
    expect(await core.listDomainReleases()).toEqual(['cf1']);
    await checkDomain({ core, saas, lookup: proof }, site.id, d.hostname);
    expect(calls).toContain('GET /custom_hostnames?hostname=www.cafe-shop.com');
    expect(await core.listDomainReleases()).toEqual([]);
    expect(await core.siteIdForHostname(d.hostname)).toBe(site.id);
  });

  it('keeps the domain waiting when Cloudflare refuses', async () => {
    const { core, site, d, api, proof } = await world();
    api((call) => (call.startsWith('GET') ? ok([]) : fail('Quota exceeded.')));
    await checkDomain({ core, saas, lookup: proof }, site.id, d.hostname);
    const after = (await core.getDomain(site.id, d.hostname))!;
    expect(after).toMatchObject({ status: 'pending', providerId: null });
    expect(after.error).toContain('Quota exceeded.');
  });
});
