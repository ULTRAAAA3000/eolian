import { describe, expect, it } from 'vitest';
import { readTar, writeTar } from '../src/archive';
import { normalizeHostname } from '../src/domains';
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

  it('adds, lists, activates, routes and removes', async () => {
    const { core } = await setup();
    const a = await core.createSite({ name: 'A' });
    const b = await core.createSite({ name: 'B' });
    const d = await core.addDomain(a.id, 'www.mysite.com', { reserved: ['eolian.site'] });
    expect(d.status).toBe('pending');
    expect(await core.siteIdForHostname('www.mysite.com')).toBeNull();
    await expect(core.addDomain(b.id, 'WWW.mysite.com')).rejects.toMatchObject({
      code: 'conflict',
    });
    await expect(
      core.addDomain(a.id, 'x.eolian.site', { reserved: ['eolian.site'] }),
    ).rejects.toBeInstanceOf(CoreError);
    await core.updateDomain('www.mysite.com', {
      status: 'active',
      providerId: 'cf1',
      dnsRecords: [{ type: 'CNAME', name: 'www', value: 'x' }],
    });
    expect(await core.siteIdForHostname('www.mysite.com')).toBe(a.id);
    expect((await core.listDomains(a.id))[0]!.dnsRecords).toHaveLength(1);
    await core.addDomain(a.id, 'a2.mysite.com');
    await core.addDomain(a.id, 'a3.mysite.com');
    await expect(core.addDomain(a.id, 'a4.mysite.com')).rejects.toMatchObject({ code: 'limit' });
    await core.removeDomain(b.id, 'www.mysite.com'); // wrong site: no effect
    expect(await core.siteIdForHostname('www.mysite.com')).toBe(a.id);
    await core.removeDomain(a.id, 'www.mysite.com');
    expect(await core.siteIdForHostname('www.mysite.com')).toBeNull();
  });
});
