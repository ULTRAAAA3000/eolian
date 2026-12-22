import { describe, expect, it } from 'vitest';
import { readTar, writeTar } from '../src/archive';
import { dohTxt } from '../src/dns';
import { CLAIM_TTL_MS, MISSING_GRACE_MS, normalizeHostname } from '../src/domains';
import { CoreError } from '../src/errors';
import { PAGE, dec, enc, setup } from './helpers';

const LIM = { maxFiles: 500, maxFileBytes: 5_000_000, maxTotalBytes: 50_000_000 };

describe('tar', () => {
  it('round-trips files, including long paths', () => {
    const long = `${'a'.repeat(90)}/${'b'.repeat(90)}/file.html`;
    const files = [
      { path: 'index.html', content: enc(PAGE()) },
      { path: long, content: enc('x'.repeat(1000)) },
      { path: 'empty.txt', content: new Uint8Array() },
    ];
    const back = readTar(writeTar(files), LIM);
    expect(back.files.map((f) => f.path)).toEqual(files.map((f) => f.path));
    expect(dec(back.files[1]!.content)).toBe('x'.repeat(1000));
    expect(back.skipped).toEqual([]);
  });

  it('strips a single top-level folder and skips hidden and unsafe entries', () => {
    const t = writeTar([
      { path: 'repo-main/index.html', content: enc('a') },
      { path: 'repo-main/.git/config', content: enc('b') },
      { path: 'repo-main/.well-known/security.txt', content: enc('c') },
      { path: 'repo-main/css/site.css', content: enc('d') },
    ]);
    const r = readTar(t, LIM);
    expect(r.files.map((f) => f.path)).toEqual([
      'index.html',
      '.well-known/security.txt',
      'css/site.css',
    ]);
    expect(r.skipped.map((s) => s.path)).toEqual(['.git/config']);
  });

  it('rejects traversal paths and enforces limits', () => {
    const r = readTar(
      writeTar([
        { path: '../evil.html', content: enc('x') },
        { path: 'ok.html', content: enc('y') },
      ]),
      LIM,
    );
    expect(r.files.map((f) => f.path)).toEqual(['ok.html']);
    expect(r.skipped).toHaveLength(1);
    expect(() =>
      readTar(writeTar([{ path: 'a.html', content: enc('xxxx') }]), { ...LIM, maxFileBytes: 2 }),
    ).toThrow(CoreError);
    expect(() => readTar(new Uint8Array(100).fill(7), LIM)).toThrow(CoreError);
  });
});

describe('export and import', () => {
  it('exports the live version and imports it as a full replacement', async () => {
    const { core } = await setup();
    const site = await core.createSite({ name: 'Demo' });
    await core.writeDraft(site.id, [
      { path: 'index.html', content: enc(PAGE('One')) },
      { path: 'old.html', content: enc(PAGE('Old')) },
    ]);
    await core.publish(site.id, { message: 'first' });
    const { tar, files } = await core.exportSite(site.id);
    expect(files).toBe(2);

    const other = await core.createSite({ name: 'Other' });
    const parsed = readTar(tar, LIM);
    await core.importFiles(other.id, parsed.files, { message: 'Imported', author: 'user' });
    expect((await core.listFiles(other.id)).map((f) => f.path).sort()).toEqual([
      'index.html',
      'old.html',
    ]);

    // Importing a smaller set removes the files that are not in it.
    await core.importFiles(other.id, [{ path: 'index.html', content: enc(PAGE('Two')) }], {
      message: 'Replace',
    });
    expect((await core.listFiles(other.id)).map((f) => f.path)).toEqual(['index.html']);
  });

  it('leaves the site untouched when checks fail, and does not clobber an open draft', async () => {
    const { core } = await setup();
    const site = await core.createSite({ name: 'Demo' });
    await core.writeDraft(site.id, [{ path: 'index.html', content: enc(PAGE('One')) }]);
    await core.publish(site.id, { message: 'first' });
    const bad = [
      {
        path: 'index.html',
        content: enc('<html><script src="https://evil.example/x.js"></script></html>'),
      },
    ];
    await expect(core.importFiles(site.id, bad, { message: 'bad' })).rejects.toBeInstanceOf(
      CoreError,
    );
    expect(dec(await core.readFile(site.id, 'index.html'))).toContain('One');
    expect((await core.draftStatus(site.id)).exists).toBe(false);

    await core.writeDraft(site.id, [{ path: 'a.html', content: enc(PAGE('A')) }]);
    await expect(
      core.importFiles(site.id, [{ path: 'index.html', content: enc(PAGE('Z')) }], {
        message: 'x',
      }),
    ).rejects.toMatchObject({ code: 'conflict' });
    expect((await core.draftStatus(site.id)).exists).toBe(true);
  });
});

describe('custom domains', () => {
  it('validates hostnames', () => {
    expect(normalizeHostname(' WWW.Example.com. ')).toEqual({ hostname: 'www.example.com' });
    for (const bad of [
      'localhost',
      '1.2.3.4',
      'a_b.com',
      '-a.com',
      'a..com',
      'x.local',
      'https://a.com',
      'a.123',
    ])
      expect(normalizeHostname(bad)).toHaveProperty('error');
  });

  const NONE = async () => [];
  const record = (token: string) => async () => [`eolian-verify=${token}`];

  it('serves a domain only after the TXT record was seen and the certificate is active', async () => {
    const { core } = await setup();
    const a = await core.createSite({ name: 'A' });
    const d = await core.addDomain(a.id, 'www.mysite.com', { reserved: ['eolian.site'] });
    expect(d).toMatchObject({ status: 'pending', verifiedAt: null });
    await expect(core.addDomain(a.id, 'WWW.mysite.com')).rejects.toMatchObject({
      code: 'conflict',
    });
    await expect(
      core.addDomain(a.id, 'x.eolian.site', { reserved: ['eolian.site'] }),
    ).rejects.toBeInstanceOf(CoreError);

    // An "active" answer from the provider alone is not enough.
    await core.updateDomain(a.id, d.hostname, { status: 'active', providerId: 'cf1' });
    expect(await core.siteIdForHostname(d.hostname)).toBeNull();
    expect((await core.verifyDomain(a.id, d.hostname, NONE)).verified).toBe(false);
    expect((await core.verifyDomain(a.id, d.hostname, record('wrong'))).verified).toBe(false);
    expect((await core.verifyDomain(a.id, d.hostname, record(d.token))).verified).toBe(true);
    expect(await core.siteIdForHostname(d.hostname)).toBe(a.id);
    await core.removeDomain(a.id, d.hostname);
    expect(await core.siteIdForHostname(d.hostname)).toBeNull();
  });

  it('does not let a squatter block a name, and a stale CNAME cannot be taken over', async () => {
    const { core } = await setup();
    const squatter = await core.createSite({ name: 'Squatter' });
    const owner = await core.createSite({ name: 'Owner' });
    const s = await core.addDomain(squatter.id, 'www.mysite.com');
    const o = await core.addDomain(owner.id, 'www.mysite.com');
    expect(o.token).not.toBe(s.token);
    // The owner's record is in DNS: the other site's claim cannot use it.
    expect((await core.verifyDomain(squatter.id, s.hostname, record(o.token))).verified).toBe(
      false,
    );
    expect((await core.verifyDomain(owner.id, o.hostname, record(o.token))).verified).toBe(true);
    expect(await core.getDomain(squatter.id, s.hostname)).toBeNull();
  });

  it('moves a domain to whoever proves control now and releases the old certificate', async () => {
    const { core } = await setup();
    const a = await core.createSite({ name: 'A' });
    const b = await core.createSite({ name: 'B' });
    const first = await core.addDomain(a.id, 'www.mysite.com');
    await core.verifyDomain(a.id, first.hostname, record(first.token));
    await core.updateDomain(a.id, first.hostname, { status: 'active', providerId: 'cf1' });
    const second = await core.addDomain(b.id, 'www.mysite.com');
    expect(await core.siteIdForHostname('www.mysite.com')).toBe(a.id);
    await core.verifyDomain(b.id, second.hostname, record(second.token));
    expect(await core.getDomain(a.id, 'www.mysite.com')).toBeNull();
    expect(await core.listDomainReleases()).toEqual(['cf1']);
  });

  it('expires unverified claims', async () => {
    const { db, core } = await setup();
    const a = await core.createSite({ name: 'A' });
    const d = await core.addDomain(a.id, 'www.mysite.com');
    await db
      .prepare(`UPDATE custom_domains SET created_at = created_at - ?`)
      .bind(CLAIM_TTL_MS)
      .run();
    expect(await core.listDomains(a.id)).toEqual([]);
    expect((await core.verifyDomain(a.id, d.hostname, record(d.token))).verified).toBe(false);
    expect(await core.getDomain(a.id, d.hostname)).toBeNull();
  });

  it('switches a domain off only after its record stayed missing', async () => {
    const { db, core } = await setup();
    const a = await core.createSite({ name: 'A' });
    const d = await core.addDomain(a.id, 'www.mysite.com');
    await core.verifyDomain(a.id, d.hostname, record(d.token));
    await core.updateDomain(a.id, d.hostname, { status: 'active', providerId: 'cf1' });
    const age = () =>
      db
        .prepare(`UPDATE custom_domains SET checked_at = 0, missing_since = missing_since - ?`)
        .bind(MISSING_GRACE_MS)
        .run();

    // Not due yet.
    expect((await core.recheckDomains(NONE)).checked).toBe(0);
    await age();
    await core.recheckDomains(async () => {
      throw new Error('SERVFAIL');
    });
    expect((await core.getDomain(a.id, d.hostname))!.missingSince).toBeNull();
    await age();
    expect((await core.recheckDomains(NONE)).lapsed).toBe(0);
    expect(await core.siteIdForHostname(d.hostname)).toBe(a.id);
    await age();
    expect((await core.recheckDomains(NONE)).lapsed).toBe(1);
    expect(await core.siteIdForHostname(d.hostname)).toBeNull();
    expect(await core.listDomainReleases()).toEqual(['cf1']);
    // Restoring the record brings it back with the same value.
    expect((await core.verifyDomain(a.id, d.hostname, record(d.token))).verified).toBe(true);
  });
});

describe('DNS over HTTPS', () => {
  const answer = (body: unknown) => dohTxt(async () => new Response(JSON.stringify(body)));

  it('reads TXT values, and tells a missing record from a failed lookup', async () => {
    expect(
      await answer({ Status: 0, Answer: [{ type: 16, data: '"eolian-ver" "ify=abc"' }] })('x'),
    ).toEqual(['eolian-verify=abc']);
    expect(await answer({ Status: 3 })('x')).toEqual([]);
    await expect(answer({ Status: 2 })('x')).rejects.toThrow();
  });
});
