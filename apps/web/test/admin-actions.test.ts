import { describe, expect, it } from 'vitest';
import { MemoryBlobStore, applyMigrations, createCore } from '@eolian/core';
import { noticeUrl, postRedirect, runAdminAction } from '../src/lib/admin/actions';
import type { AdminContext, AdminDeps } from '../src/lib/admin/auth';
import { loadAdminConfig } from '../src/lib/admin/config';
import { sqliteD1 } from './support';

const ORIGIN = 'https://eolian.test';
const enc = (s: string) => new TextEncoder().encode(s);
const PAGE =
  '<!doctype html><html><head><title>t</title><meta name="description" content="d"></head><body>x</body></html>';

async function world() {
  const db = sqliteD1();
  await applyMigrations(db);
  const core = createCore({ db, blobs: new MemoryBlobStore() });
  const config = loadAdminConfig({
    ADMIN_USERNAME: 'owner',
    ADMIN_PASSWORD_HASH: 'pbkdf2$sha256$100000$AAAAAAAAAAAAAAAA$BBBBBBBBBBBBBBBB',
    ADMIN_SESSION_SECRET: 'x'.repeat(40),
    TURNSTILE_SITE_KEY: 'a',
    TURNSTILE_SECRET_KEY: 'b',
  })!;
  const deps: AdminDeps = { core, config, origin: ORIGIN };
  const ctx: AdminContext = {
    session: { id: 's', createdAt: 0, lastSeenAt: 0, expiresAt: 0, userAgent: '' },
    csrf: 'csrf-token',
    ipHash: 'iphash',
  };
  return { core, deps, ctx };
}
const fd = (o: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) f.set(k, v);
  return f;
};

describe('admin actions', () => {
  it('blocks and unblocks an account, requiring a reason, and audits both', async () => {
    const { core, deps, ctx } = await world();
    const a = await core.upsertAccount({ googleSub: 'g', email: 'a@example.com' });
    const { token } = await core.createSession(a.id);
    const r1 = await runAdminAction(deps, ctx, fd({ action: 'user.block', id: a.id }));
    expect(r1.ok).toBe(false);
    expect(await core.accountForSession(token)).not.toBeNull();
    const r2 = await runAdminAction(
      deps,
      ctx,
      fd({ action: 'user.block', id: a.id, reason: 'spam sender' }),
    );
    expect(r2.ok).toBe(true);
    expect(await core.accountForSession(token)).toBeNull();
    await runAdminAction(deps, ctx, fd({ action: 'user.unblock', id: a.id }));
    const log = await core.admin.listAudit();
    expect(log.map((e) => e.action)).toEqual(['user.unblock', 'user.block']);
    expect(log[1]!.detail).toContain('spam sender');
    expect(log[1]!.ipHash).toBe('iphash');
  });

  it('suspends a site (tokens revoked) and restores an older version', async () => {
    const { core, deps, ctx } = await world();
    const site = await core.createSite({ name: 'S' });
    await core.writeDraft(site.id, [{ path: 'index.html', content: enc(PAGE) }]);
    const v1 = (await core.publish(site.id, { message: 'one' })).commit;
    await core.writeDraft(site.id, [
      { path: 'index.html', content: enc(PAGE.replace('>x<', '>y<')) },
    ]);
    await core.publish(site.id, { message: 'two' });
    const rb = await runAdminAction(
      deps,
      ctx,
      fd({ action: 'site.rollback', id: site.id, commit: v1.id }),
    );
    expect(rb).toMatchObject({ ok: true });
    expect((await core.history(site.id)).commits[0]).toMatchObject({
      kind: 'rollback',
      author: 'system',
    });

    const token = await core.issueSiteToken(site.id);
    expect(
      (
        await runAdminAction(
          deps,
          ctx,
          fd({ action: 'site.suspend', id: site.id, reason: 'phishing' }),
        )
      ).ok,
    ).toBe(true);
    expect((await core.getSite(site.id)).status).toBe('suspended');
    expect(await core.siteForToken(token)).toBeNull();
    // domain errors come back as messages, not exceptions
    const again = await runAdminAction(
      deps,
      ctx,
      fd({ action: 'site.suspend', id: site.id, reason: 'phishing' }),
    );
    expect(again.ok).toBe(false);
    expect(
      (await runAdminAction(deps, ctx, fd({ action: 'site.unsuspend', id: site.id }))).ok,
    ).toBe(true);
  });

  it('rejects unknown actions and missing targets', async () => {
    const { deps, ctx } = await world();
    expect((await runAdminAction(deps, ctx, fd({ action: 'rm.everything', id: 'x' }))).ok).toBe(
      false,
    );
    expect((await runAdminAction(deps, ctx, fd({ action: 'user.unblock' }))).ok).toBe(false);
    expect((await runAdminAction(deps, ctx, fd({ action: 'user.unblock', id: 'nope' }))).ok).toBe(
      false,
    );
  });

  it('postRedirect needs the CSRF token and a same-origin request', async () => {
    const { deps, ctx } = await world();
    const mk = (body: Record<string, string>, origin = ORIGIN) =>
      new Request(`${ORIGIN}/admin/users/x`, {
        method: 'POST',
        headers: { origin },
        body: new URLSearchParams(body),
      });
    const url = new URL(`${ORIGIN}/admin/users/x`);
    expect(
      (await postRedirect(mk({ action: 'user.unblock', id: 'x' }), url, deps, ctx)).status,
    ).toBe(403);
    expect(
      (
        await postRedirect(
          mk({ _csrf: 'csrf-token', action: 'user.unblock', id: 'x' }, 'https://evil.test'),
          url,
          deps,
          ctx,
        )
      ).status,
    ).toBe(403);
    const ok = await postRedirect(
      mk({ _csrf: 'csrf-token', action: 'user.unblock', id: 'x' }),
      url,
      deps,
      ctx,
    );
    expect(ok.status).toBe(303);
    expect(ok.headers.get('location')).toMatch(/^\/admin\/users\/x\?err=/);
  });

  it('builds notice urls that stay on the page', () => {
    expect(noticeUrl('/admin/sites/a', { ok: true, message: 'Done & dusted' })).toBe(
      '/admin/sites/a?ok=Done+%26+dusted',
    );
  });
});

describe('admin limits', () => {
  it('saves new limits, refuses nonsense and writes the change to the audit log', async () => {
    const { core, deps, ctx } = await world();
    const values = {
      action: 'limits.save',
      id: 'limits',
      pictureBytes: '2',
      picturesPerSite: '100',
      siteBytes: '50',
      storageBytes: '0,5',
      unclaimedSiteBytes: '100',
      uploadBytesPerDay: '300',
      platformStorageBytes: '50',
      sites: '3',
      formMessagesPerMonth: '500',
      publishesPerSitePerDay: '100',
      unclaimedSitesPerHour: '200',
    };
    const bad = await runAdminAction(deps, ctx, fd({ ...values, sites: '2.5' }));
    expect(bad.ok).toBe(false);
    expect((await core.limits.current()).sites).toBe(5);
    expect((await runAdminAction(deps, ctx, fd(values))).ok).toBe(true);
    expect(await core.limits.current()).toMatchObject({
      pictureBytes: 2 * 1024 * 1024,
      storageBytes: 512 * 1024 * 1024,
      sites: 3,
    });
    expect((await core.admin.listAudit()).map((e) => e.action)).toEqual(['limits.save']);
  });
});
