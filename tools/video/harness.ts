/* eslint-disable @typescript-eslint/no-explicit-any -- a script that drives a page */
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

/** The world outside of Eolian, for a film that needs more of it than email. */
export interface Outside {
  /** Answers the Worker's requests to other hosts; null when nobody lives there. */
  fetch?: (req: Request) => Promise<Response | null>;
  /** Stands in for Cloudflare Browser Run: the action and its options. */
  browser?: (action: string, options: Record<string, any>) => Promise<Response>;
}
/** The BROWSER binding is called by method, so it needs a Worker of its own. */
const BROWSER_WORKER = `import { WorkerEntrypoint } from 'cloudflare:workers';
export class Browser extends WorkerEntrypoint {
  quickAction(action, options) {
    return fetch('https://browser.film/' + action, { method: 'POST', body: JSON.stringify(options) });
  }
}
export default {};`;

export async function boot(outside: Outside = {}) {
  const bundle = join(out, 'bundle');
  const files = walk(bundle).filter((f) => f.endsWith('.mjs'));
  files.sort((a) => (a.endsWith('/entry.mjs') ? -1 : 1));
  const compatibilityDate = '2026-12-01';
  const main = {
    name: 'eolian',
    modules: files.map((f) => ({ type: 'ESModule', path: f, contents: readFileSync(f, 'utf8') })),
    modulesRoot: bundle,
    compatibilityDate,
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
      if (new URL(req.url).hostname !== 'api.resend.com')
        return (await outside.fetch?.(req)) ?? new Response('', { status: 503 });
      outbox.push((await req.json()) as Mail);
      return new Response('{"id":"film"}', { headers: { 'content-type': 'application/json' } });
    },
    serviceBindings: outside.browser ? { BROWSER: { name: 'browser', entrypoint: 'Browser' } } : {},
  };
  const helper = {
    name: 'browser',
    modules: [{ type: 'ESModule', path: 'browser.mjs', contents: BROWSER_WORKER }],
    compatibilityDate,
    outboundService: async (req: Request) =>
      outside.browser!(new URL(req.url).pathname.slice(1), await req.json()),
  };
  const mf = new Miniflare(
    convertV4MiniflareOptions({ workers: outside.browser ? [main, helper] : [main] }),
  );
  const db = await mf.getD1Database('CMS_DB', 'eolian');
  const bucket = await mf.getR2Bucket('CMS_FILES', 'eolian');
  await applyMigrations(db);
  const core = createCore({ db, blobs: r2BlobStore(bucket) });
  const accounts = createAccounts(
    db,
    { now: () => Date.now(), id: (p: string) => p + '_' + Math.random().toString(16).slice(2, 12) },
    core.getSite,
  );
  return { mf, db, core, accounts, assets: join(out, 'assets') };
}
