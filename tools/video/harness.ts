import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
export const R = fileURLToPath(new URL('../..', import.meta.url)).replace(/\/$/, '');
const P = R + '/node_modules/.pnpm/';
const mfDir =
  P + readdirSync(P).find((d) => d.startsWith('miniflare@'))! + '/node_modules/miniflare';
export const { Miniflare, convertV4MiniflareOptions, Response } = await import(
  mfDir + '/dist/src/index.js'
);
const { createCore } = await import(R + '/packages/core/src/core.ts');
const { createAccounts } = await import(R + '/packages/core/src/accounts.ts');
const { r2BlobStore } = await import(R + '/packages/core/src/adapters.ts');
const { applyMigrations } = await import(R + '/packages/core/src/schema.ts');
const out = R + '/apps/web/.cloudflare/output/v1/workers/default';

function walk(d: string): string[] {
  return readdirSync(d, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)],
  );
}
export interface Mail {
  to: string[];
  subject: string;
  html: string;
}
/** Emails the product tried to send. Nothing leaves the machine. */
export const outbox: Mail[] = [];

/** What stands in for the world outside: other sites, and Cloudflare's browser. */
export interface Outside {
  /** Answers a request that leaves the Worker; null when it is not known. */
  fetch?(req: Request): Promise<Response | null>;
  /** Cloudflare Browser Run, played by the Chromium of this machine. */
  browser?(action: string, options: Record<string, unknown>): Promise<Response>;
}
/** The binding is an object with a method, so it needs a small Worker of its own. */
const BROWSER_WORKER = `import { WorkerEntrypoint } from 'cloudflare:workers';
export default class extends WorkerEntrypoint {
  quickAction(action, options) {
    return fetch('http://browser.local/' + action, { method: 'POST', body: JSON.stringify(options) });
  }
}`;

export async function boot(outside: Outside = {}) {
  const bundle = join(out, 'bundle');
  const files = walk(bundle).filter((f) => f.endsWith('.mjs'));
  files.sort((a) => (a.endsWith('/entry.mjs') ? -1 : 1));
  const { browser: chromium } = outside;
  const web = {
    name: 'web',
    modules: files.map((f) => ({ type: 'ESModule', path: f, contents: readFileSync(f, 'utf8') })),
    modulesRoot: bundle,
    compatibilityDate: '2026-12-01',
    compatibilityFlags: ['nodejs_compat'],
    d1Databases: ['CMS_DB', 'WAITLIST_DB'],
    r2Buckets: ['CMS_FILES'],
    kvNamespaces: ['SESSION'],
    bindings: {
      SITES_DOMAIN: 'eolian.fyi',
      EXTENSIONS_SECRET: 'x'.repeat(48),
      RESEND_API_KEY: 're_film',
    },
    outboundService: async (req: Request) => {
      const known = await outside.fetch?.(req);
      if (known) return known;
      if (new URL(req.url).hostname !== 'api.resend.com') return new Response('', { status: 503 });
      outbox.push((await req.json()) as Mail);
      return new Response('{"id":"film"}', { headers: { 'content-type': 'application/json' } });
    },
    serviceBindings: chromium ? { BROWSER: 'browser' } : {},
  };
  const workers: object[] = [web];
  if (chromium)
    workers.push({
      name: 'browser',
      modules: true,
      script: BROWSER_WORKER,
      compatibilityDate: '2026-12-01',
      outboundService: async (req: Request) =>
        chromium(new URL(req.url).pathname.slice(1), (await req.json()) as Record<string, unknown>),
    });
  const mf = new Miniflare(convertV4MiniflareOptions({ workers }));
  const db = await mf.getD1Database('CMS_DB');
  const bucket = await mf.getR2Bucket('CMS_FILES');
  await applyMigrations(db);
  const core = createCore({ db, blobs: r2BlobStore(bucket) });
  const accounts = createAccounts(
    db,
    { now: () => Date.now(), id: (p: string) => p + '_' + Math.random().toString(16).slice(2, 12) },
    core.getSite,
  );
  return { mf, db, core, accounts, assets: join(out, 'assets') };
}
