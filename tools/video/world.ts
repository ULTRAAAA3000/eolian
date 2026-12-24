/* eslint-disable no-undef, @typescript-eslint/no-explicit-any -- a script for Node and a bare page */
import { readFileSync, existsSync, statSync } from 'node:fs';
import { join, extname } from 'node:path';
import { createRequire } from 'node:module';
import { boot, R, type Outside } from './harness';
const { chromium } = createRequire(import.meta.url)('playwright');

const L = R + '/apps/web/public/landing/';
export async function world(outside: Outside = {}) {
  const h = await boot(outside);
  const { core, accounts } = h;
  const acc = await accounts.upsertAccount({
    googleSub: 'g1',
    email: 'mila@example.com',
    name: 'Mila',
  });
  const { token } = await accounts.createSession(acc.id);
  const site = await core.createSite({ name: 'Mila’s Bakery', accountId: acc.id });
  const enc = (s: string) => new TextEncoder().encode(s);
  const page = (
    hours: boolean,
  ) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Mila's Bakery</title><meta name="description" content="Sourdough and morning buns, baked in small batches."><style>
body{margin:0;font-family:Inter,system-ui,sans-serif;background:#f6f0e6;color:#2a1a10}
nav{display:flex;justify-content:space-between;padding:18px 22px;font-size:14px}nav b{font-size:17px}
.ph{margin:0 14px;border-radius:18px;overflow:hidden;height:290px}.ph img{width:100%;height:100%;object-fit:cover}
main{padding:24px 22px}h1{font-size:42px;line-height:1.02;letter-spacing:-.035em;margin:0 0 12px}p{margin:0 0 18px;line-height:1.5;color:#6b584b;font-size:16px}
.cta{display:inline-block;background:#3b1f10;color:#fff;border-radius:10px;padding:13px 20px;font-weight:600;font-size:15px}
.list{margin-top:26px;border-top:1px solid #e2d6c4}.list div{display:flex;justify-content:space-between;padding:13px 0;border-bottom:1px solid #e2d6c4;font-size:15px}
.hours{margin-top:22px;background:#3b1f10;color:#fbe9d0;border-radius:16px;padding:18px 20px}.hours b{display:block;font-size:13px;letter-spacing:.12em;text-transform:uppercase;opacity:.75;margin-bottom:6px}.hours span{font-size:24px;font-weight:600}
</style></head><body><nav><b>Mila's</b><span>Bread · Visit · Contact</span></nav><div class="ph"><img src="/bread.webp" alt="Fresh bread"></div><main><h1>Bread that takes its time.</h1><p>Sourdough and morning buns, baked in small batches.</p>${hours ? '<div class="hours"><b>New opening hours</b><span>Sunday 8 to 14</span></div>' : '<span class="cta">Order for tomorrow</span>'}<div class="list"><div><span>Sourdough loaf</span><span>€4.50</span></div><div><span>Rye, seeded</span><span>€5.20</span></div><div><span>Butter croissant</span><span>€2.80</span></div></div></main></body></html>`;
  await core.writeDraft(site.id, [
    { op: 'put', path: 'index.html', content: enc(page(false)) },
    {
      op: 'put',
      path: 'bread.webp',
      content: new Uint8Array(readFileSync(L + 'sourdough-960.webp')),
    },
  ] as any);
  await core.publish(site.id, { message: 'First version: menu and prices', author: 'user' });
  const now = Date.now();
  await h.db
    .prepare(
      `INSERT INTO oauth_clients (id,name,redirect_uris,created_at) VALUES ('c1','Claude','[]',?)`,
    )
    .bind(now)
    .run();
  await h.db
    .prepare(
      `INSERT INTO oauth_grants (id,client_id,account_id,created_at,access_hash,access_expires_at,refresh_hash,refresh_expires_at) VALUES ('g1','c1',?,?,'a',?,'r',?)`,
    )
    .bind(acc.id, now, now + 9e8, now + 9e8)
    .run();
  return { ...h, acc, token, site, page, enc };
}

const MIME: Record<string, string> = {
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
  '.jpg': 'image/jpeg',
};
export async function browser(w: Awaited<ReturnType<typeof world>>, extra: any = {}) {
  const b = await chromium.launch();
  const ctx = await b.newContext({
    viewport: { width: 390, height: 780 },
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
    ...extra,
  });
  await ctx.addCookies([
    {
      name: 'eol_session',
      value: w.token,
      domain: 'eolian.app',
      path: '/',
      secure: true,
      httpOnly: true,
    },
  ]);
  await ctx.route(/^https:\/\/([^/]*\.)?eolian\.(app|fyi)\//, async (route) => {
    const req = route.request();
    const u = new URL(req.url());
    const f = join(w.assets, decodeURIComponent(u.pathname));
    if (
      u.hostname === 'eolian.app' &&
      req.method() === 'GET' &&
      extname(u.pathname) &&
      existsSync(f) &&
      statSync(f).isFile()
    )
      return route.fulfill({
        body: readFileSync(f),
        contentType: MIME[extname(f)] ?? 'application/octet-stream',
      });
    if (u.hostname.endsWith('eolian.fyi') && (w as any).serveReal) {
      const slug = u.hostname.split('.')[0]!.replace(/^preview--/, '');
      const made = await w.core.getSiteBySlug(slug);
      const siteId = made?.id ?? (w as any).previewSite;
      if (u.hostname.includes('preview')) {
        const path = u.pathname === '/' ? 'index.html' : u.pathname.slice(1);
        const body = Buffer.from(await w.core.readFile(siteId, path, 'draft'));
        return route.fulfill({
          body,
          contentType: MIME[extname(path)] ?? 'text/html',
        });
      }
      const r = await w.core.serve(siteId, u.pathname, { baseUrl: u.origin });
      return route.fulfill({
        status: r.status,
        headers: r.headers as Record<string, string>,
        body: r.body ? Buffer.from(r.body) : '',
      });
    }
    if (u.hostname.endsWith('eolian.fyi')) {
      if (u.pathname.endsWith('bread.webp'))
        return route.fulfill({
          body: readFileSync(L + 'sourdough-960.webp'),
          contentType: 'image/webp',
        });
      return route.fulfill({
        body:
          (u.hostname.includes('preview--') ? (w as any).draftHtml : (w as any).liveHtml) ??
          w.page(u.hostname.includes('preview--') || (w as any).published === true),
        contentType: 'text/html',
      });
    }
    if (u.pathname === '/doctor' || u.pathname === '/site-doctor') {
      for (const c of [
        join(w.assets, u.pathname + '.html'),
        join(w.assets, u.pathname, 'index.html'),
      ])
        if (existsSync(c))
          return route.fulfill({ body: readFileSync(c), contentType: 'text/html' });
    }
    const headers = await req.allHeaders();
    for (const k of Object.keys(headers)) if (k.startsWith(':')) delete headers[k];
    const res = await w.mf.dispatchFetch(req.url(), {
      method: req.method(),
      headers,
      body: req.postDataBuffer() ?? undefined,
      redirect: 'manual',
    });
    const hs: Record<string, string> = {};
    res.headers.forEach((v: string, k: string) => {
      if (
        ![
          'content-encoding',
          'content-length',
          'transfer-encoding',
          'x-frame-options',
          'content-security-policy',
        ].includes(k)
      )
        hs[k] = v;
    });
    const cookies = res.headers.getSetCookie?.() ?? [];
    if (cookies.length) hs['set-cookie'] = cookies.join('\n');
    // a browser follows a redirect outside this interception, so it is followed by the page instead
    const to = res.headers.get('location');
    if (res.status >= 300 && res.status < 400 && to && req.isNavigationRequest())
      return route.fulfill({
        status: 200,
        headers: { ...hs, 'content-type': 'text/html', location: '' },
        body: `<script>location.replace(${JSON.stringify(new URL(to, u).href)})</script>`,
      });
    await route.fulfill({
      status: res.status,
      headers: hs,
      body: Buffer.from(await res.arrayBuffer()),
    });
  });
  return { b, ctx };
}
