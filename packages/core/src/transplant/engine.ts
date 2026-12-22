import { collectFacts } from '../canon/collect';
import { isPagePath } from '../pages';
import { DEFAULT_LIMITS } from '../checks';
import type { LookupTxt } from '../dns';
import { CoreError } from '../errors';
import { pictureKind, safeFile } from '../files';
import { extensionOf } from '../paths';
import type { DraftOp, Site } from '../types';
import type { Core } from '../core';
import { bareHost, canonicalPage, isPageLink, parseSiteUrl, placeFor, sameSite } from './address';
import { rewriteCss } from './css';
import { transformPage, type AssetKind, type FormInfo, type PageHooks } from './html';
import {
  describe,
  discover,
  MAX_PAGES,
  pageAt,
  pageText,
  type Download,
  type ScanResult,
} from './scan';
import { type Job, type JobAsset, type JobData, type JobPage } from './store';
import { checkProof } from './verify';

/**
 * Moving a site: look, prove it is yours, then copy it in steps into the draft of a new site.
 * Nothing is published; the owner compares and presses Publish.
 */

export const MAX_ASSETS = 300;
export const MAX_COPY_BYTES = 40 * 1024 * 1024;
const MAX_CSS_BYTES = 1024 * 1024;
const MAX_IMPORT_DEPTH = 3;
const ASSETS_PER_STEP = 6;
/** A step holds all its downloads at once, so less than what Images would accept. */
const HEAVY_PICTURE_BYTES = 8 * 1024 * 1024;
const MAX_TRIES = 3;
const MAX_FORM_NAMES = 30;
const ASSET_DIR = 'moved-assets';

export interface Rendered {
  html: string;
  finalUrl: URL;
  status: number;
}
/** The page as a browser shows it. Throw `RenderBusy` when it should simply be tried later. */
export type Render = (url: URL) => Promise<Rendered>;

export class RenderBusy extends Error {
  /** `free`: turned away before a browser was opened, so the try does not count. */
  constructor(
    message: string,
    readonly free = false,
  ) {
    super(message);
  }
}

export interface EngineDeps {
  core: Core;
  download: Download;
  lookupTxt: LookupTxt;
  render: Render;
  /** Where a form of the copied site posts. */
  formUrl(site: Site, name: string): string;
}

const decoder = new TextDecoder();
const encoder = new TextEncoder();

const startPage = async (input: string, download: Download) => {
  const typed = parseSiteUrl(input);
  const res = await download(typed, 2 * 1024 * 1024);
  if (!sameSite(res.url, typed))
    throw new CoreError(
      'invalid',
      `That address forwards to ${res.url.hostname}. Enter the address your site is really on.`,
    );
  if (res.status !== 200 || !/html/i.test(res.contentType))
    throw new CoreError('invalid', 'No web page answers at that address.');
  return { url: res.url, html: pageText(res) };
};

export async function scanSite(input: string, download: Download): Promise<ScanResult> {
  const home = await startPage(input, download);
  const { facts } = transformPage(home.html, home.url, {
    asset: () => null,
    link: () => null,
    form: () => null,
  });
  return describe(home.url, home.html, facts, await discover(home.url, home.html, download));
}

function jobPage(url: URL): JobPage {
  const place = placeFor(url)!;
  return {
    url: url.toString(),
    file: place.file,
    address: place.address,
    status: 'waiting',
    notes: place.moved ? [`Its address changes to ${decodeURI(place.address)}`] : [],
  };
}

/**
 * A menu drawn by scripts is not in the source the first look reads, only in what the browser
 * shows: its pages join the copy as they are seen.
 */
function addPages(data: JobData, start: URL, links: URL[]): void {
  const over = (data.over ??= []);
  for (const link of links) {
    const at = pageAt(link, start);
    if (!at || at === 'unplaceable') continue;
    if (data.pages.some((p) => p.file === at.file) || over.includes(at.file)) continue;
    if (data.pages.length < MAX_PAGES) data.pages.push(jobPage(at.url));
    else if (over.length < 500) over.push(at.file);
  }
}

export async function startCopy(
  input: string,
  accountId: string,
  deps: Pick<EngineDeps, 'core' | 'download' | 'lookupTxt'>,
): Promise<Job> {
  const { core, download } = deps;
  const home = await startPage(input, download);
  await core.transplant.assertCanStart(accountId);
  const token = await core.transplant.proofToken(accountId, home.url.hostname);
  if (!(await checkProof(home.url, token, deps)))
    throw new CoreError(
      'blocked',
      `We could not find the proof on ${home.url.hostname} yet. Add one of the three below and try again.`,
    );
  const { facts } = transformPage(home.html, home.url, {
    asset: () => null,
    link: () => null,
    form: () => null,
  });
  const found = await discover(home.url, home.html, download);
  const look = describe(home.url, home.html, facts, found);
  const data: JobData = {
    pages: found.pages.map(jobPage),
    over: found.over,
    assets: [],
    bytes: 0,
    warnings: look.warnings,
    lost: look.lost,
    forms: [],
    problems: [],
  };
  const site = await core.createSite({ name: look.title.slice(0, 80), accountId });
  try {
    return await core.transplant.createJob({
      accountId,
      siteId: site.id,
      startUrl: home.url.toString(),
      data,
    });
  } catch (e) {
    await core.deleteSite(accountId, site.id).catch(() => undefined);
    throw e;
  }
}

/** Removes the half-made site of a copy that will not finish. A published one is the owner's. */
async function discardSite(core: Core, job: Job): Promise<void> {
  const site = await core.getSite(job.siteId).catch(() => null);
  if (site && !site.liveCommitId)
    await core.deleteSite(job.accountId, site.id).catch(() => undefined);
}

export async function cancelCopy(core: Core, accountId: string, jobId: string): Promise<void> {
  const job = await core.transplant.getJob(accountId, jobId);
  if (!job || job.status === 'done') return;
  if (job.status !== 'failed') await core.transplant.endJob(job, 'cancelled');
  await discardSite(core, job);
}

function addAsset(data: JobData, url: URL, kind: AssetKind, depth = 0): void {
  const clean = new URL(url);
  clean.hash = '';
  const key = clean.toString();
  if (key.length > 2000 || data.assets.length >= MAX_ASSETS) return;
  if (data.assets.some((a) => a.url === key)) return;
  data.assets.push({ url: key, kind, status: 'waiting', depth });
}

const hooks = (start: URL, data: JobData, links: URL[]): PageHooks => ({
  asset: (url, kind) => {
    addAsset(data, url, kind);
    return url.toString();
  },
  link: (url) => {
    if (sameSite(url, start)) {
      if (isPageLink(url)) links.push(url);
      else addAsset(data, url, 'file');
    }
    return url.toString();
  },
  form: () => null,
});

async function renderStep(job: Job, deps: EngineDeps): Promise<void> {
  const { data } = job;
  const i = data.pages.findIndex((p) => p.status === 'waiting');
  if (i < 0) {
    job.status = 'assets';
    return;
  }
  const page = data.pages[i]!;
  const start = new URL(job.startUrl);
  const url = new URL(page.url);
  // Counted before the browser opens: a page that kills the step must not be opened for ever.
  page.tries = (page.tries ?? 0) + 1;
  await deps.core.transplant.noteJob(job);
  try {
    if (page.tries > MAX_TRIES) throw new CoreError('invalid', 'It did not finish loading.');
    const res = await deps.render(url);
    // A forwarding page could otherwise make us copy somebody else's site.
    if (!sameSite(res.finalUrl, start))
      throw new CoreError('invalid', 'It forwards to another site.');
    if (res.status >= 400) throw new CoreError('invalid', `It answered with error ${res.status}.`);
    const links: URL[] = [];
    const { facts } = transformPage(res.html, res.finalUrl, hooks(start, data, links));
    await deps.core.transplant.stage(job.id, `p${i}`, encoder.encode(res.html));
    if (res.finalUrl.toString() !== page.url && res.finalUrl.toString().length <= 2000)
      page.base = res.finalUrl.toString();
    page.status = 'copied';
    addPages(data, start, links);
    page.title = facts.title;
    if (facts.words < 5 && facts.images === 0) page.notes.push('Looks empty. Compare it.');
    if (facts.scripts)
      page.notes.push(`${facts.scripts} ${facts.scripts === 1 ? 'script' : 'scripts'} left out`);
    if (facts.droppedFrames.length)
      page.notes.push(
        `Frames left out: ${[...new Set(facts.droppedFrames)].slice(0, 3).join(', ')}`,
      );
    if (facts.forms.some((f) => f.type === 'login' || f.type === 'payment'))
      page.notes.push('A sign-in or payment form was removed');
  } catch (e) {
    if (e instanceof RenderBusy) {
      if (e.free) page.tries--;
      throw e;
    }
    page.status = 'failed';
    page.notes.push(e instanceof CoreError ? e.message : 'It could not be opened.');
    if (i === 0) {
      job.status = 'failed';
      data.error = `The start page could not be copied. ${page.notes.at(-1)}`;
    }
  }
}

const ascii = (b: Uint8Array, at: number, n: number) =>
  String.fromCharCode(...b.subarray(at, at + n));

/** File type by content, not by what the other server says. Null: not something a page needs. */
export function assetExtension(kind: AssetKind, bytes: Uint8Array, type: string): string | null {
  const picture = pictureKind(bytes);
  if (picture) return picture === 'jpeg' ? 'jpg' : picture;
  const head = ascii(bytes, 0, 4);
  if (head === 'wOFF') return 'woff';
  if (head === 'wOF2') return 'woff2';
  if (head === 'OTTO') return 'otf';
  if (ascii(bytes, 0, 4) === '\0\x01\0\0') return 'ttf';
  if (head === '%PDF') return 'pdf';
  if (ascii(bytes, 4, 4) === 'ftyp') return 'mp4';
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3)
    return 'webm';
  const text = decoder.decode(bytes.subarray(0, 1000)).trimStart().toLowerCase();
  if (/^<(\?xml|svg|!--)/.test(text) && text.includes('<svg')) return 'svg';
  // A stylesheet has no signature. An error page in its place starts with "<".
  if (kind === 'css' && !text.startsWith('<') && !/html/i.test(type) && !bytes.includes(0))
    return 'css';
  return null;
}

function assetPath(url: string, index: number, ext: string): string {
  const last = new URL(url).pathname.split('/').filter(Boolean).pop() ?? '';
  const name = last
    .replace(/\.[a-z0-9]{1,5}$/i, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return `${ASSET_DIR}/${index}${name ? `-${name}` : ''}.${ext}`;
}

function skip(a: JobAsset, reason: string) {
  a.status = 'skipped';
  a.reason = reason;
}

async function assetStep(job: Job, deps: EngineDeps): Promise<void> {
  const { data } = job;
  const batch = data.assets
    .map((a, i) => ({ a, i }))
    .filter(({ a }) => a.status === 'waiting')
    .slice(0, ASSETS_PER_STEP);
  if (!batch.length) {
    job.status = 'building';
    return;
  }
  const got = await Promise.all(
    batch.map(({ a }) =>
      deps
        .download(
          new URL(a.url),
          a.kind === 'css'
            ? MAX_CSS_BYTES
            : a.kind === 'image'
              ? // Made lighter as it is stored (shrink.ts), where the limit on the result applies.
                HEAVY_PICTURE_BYTES
              : DEFAULT_LIMITS.maxFileBytes,
        )
        .catch((e: unknown) => (e instanceof CoreError ? e.message : 'could not be downloaded')),
    ),
  );
  const ops: DraftOp[] = [];
  for (const [n, { a, i }] of batch.entries()) {
    const res = got[n]!;
    if (typeof res === 'string') {
      skip(a, res);
      continue;
    }
    const ext = res.status === 200 ? assetExtension(a.kind, res.bytes, res.contentType) : null;
    if (!ext) {
      skip(a, res.status === 200 ? 'not a file a page can use' : `error ${res.status}`);
      continue;
    }
    if (data.bytes + res.bytes.length > MAX_COPY_BYTES) {
      skip(a, 'the copy is full (40 MB)');
      continue;
    }
    const path = assetPath(a.url, i, ext);
    if (ext === 'css') {
      // Written at the end, when the files it loads have their new names.
      await deps.core.transplant.stage(job.id, `c${i}`, res.bytes);
      rewriteCss(decoder.decode(res.bytes), res.url, (url, kind) => {
        if (kind !== 'css') addAsset(data, url, 'image', a.depth);
        else if (a.depth < MAX_IMPORT_DEPTH) addAsset(data, url, 'css', a.depth + 1);
        return url.toString();
      });
      a.kind = 'css';
      if (res.url.toString() !== a.url && res.url.toString().length <= 2000)
        a.base = res.url.toString();
    } else {
      try {
        ops.push({ path, content: safeFile(path, res.bytes) });
      } catch (e) {
        if (!(e instanceof CoreError)) throw e;
        skip(a, e.message.slice(e.message.indexOf(':') + 2));
        continue;
      }
    }
    data.bytes += res.bytes.length;
    a.status = 'done';
    a.path = path;
  }
  if (ops.length) await deps.core.writeDraft(job.siteId, ops);
}

const formName = (data: JobData, address: string, info: FormInfo): string => {
  const key = info.fields.join(',');
  const same = data.forms.find((f) => f.fields.join(',') === key);
  if (same) return same.name;
  if (data.forms.length >= MAX_FORM_NAMES) return data.forms.at(-1)!.name;
  const name = data.forms.length ? `contact-${data.forms.length + 1}` : 'contact';
  data.forms.push({ name, page: address, fields: info.fields });
  return name;
};

/** Writes in pieces that respect the draft's limit of files per call. */
async function writeAll(deps: EngineDeps, siteId: string, ops: DraftOp[]) {
  for (let i = 0; i < ops.length; i += 50) await deps.core.writeDraft(siteId, ops.slice(i, i + 50));
}

async function buildStep(job: Job, deps: EngineDeps): Promise<void> {
  const { data } = job;
  const site = await deps.core.getSite(job.siteId);
  const start = new URL(job.startUrl);
  const paths = new Map(
    data.assets.flatMap((a) => (a.status === 'done' ? [[a.url, `/${a.path}`] as const] : [])),
  );
  const pages = new Map(
    data.pages.flatMap((p) => (p.status === 'copied' ? [[p.file, p.address] as const] : [])),
  );
  const local = (url: URL) => {
    const clean = new URL(url);
    clean.hash = '';
    const path = paths.get(clean.toString());
    // "sprite.svg#icon" still has to point at the icon.
    return path ? `${path}${url.hash}` : null;
  };
  const ops: DraftOp[] = [];
  for (const [i, a] of data.assets.entries()) {
    if (a.status !== 'done' || extensionOf(a.path!) !== 'css') continue;
    const bytes = await deps.core.transplant.staged(job.id, `c${i}`);
    if (!bytes) continue;
    const css = rewriteCss(decoder.decode(bytes), new URL(a.base ?? a.url), (url) => local(url));
    ops.push({ path: a.path!, content: encoder.encode(css) });
  }
  data.forms = [];
  for (const [i, page] of data.pages.entries()) {
    if (page.status !== 'copied') continue;
    const bytes = await deps.core.transplant.staged(job.id, `p${i}`);
    if (!bytes) throw new Error(`staged page ${i} is missing`);
    const { html } = transformPage(decoder.decode(bytes), new URL(page.base ?? page.url), {
      asset: (url) => local(url),
      link: (url) => {
        if (sameSite(url, start)) {
          const file = local(url);
          if (file) return file;
          const clean = canonicalPage(url);
          const place = isPageLink(clean) ? placeFor(clean) : null;
          const address = place && pages.get(place.file);
          if (address) return `${address}${url.hash}`;
        }
        return url.toString();
      },
      form: (info) => deps.formUrl(site, formName(data, page.address, info)),
    });
    ops.push({ path: page.file, content: encoder.encode(html) });
  }
  const name = (data.pages[0]?.title || bareHost(start.hostname)).slice(0, 80);
  ops.push({
    path: 'site.json',
    content: encoder.encode(`${JSON.stringify({ name }, null, 2)}\n`),
  });
  // Contacts the old site states plainly are offered to the owner as facts.
  const collected = collectFacts(
    ops.flatMap((op) =>
      'content' in op && isPagePath(op.path)
        ? [{ path: op.path, html: decoder.decode(op.content) }]
        : [],
    ),
  );
  for (const page of collected.pages) {
    const op = ops.find((o) => o.path === page.path);
    if (op && 'content' in op) op.content = encoder.encode(page.html);
  }
  await writeAll(deps, job.siteId, ops);
  if (collected.facts.length) {
    try {
      await deps.core.proposeCanon(job.siteId, { facts: collected.facts });
    } catch (e) {
      // A copy never fails over this; the owner can add the facts by hand.
      if (!(e instanceof CoreError)) throw e;
    }
  }
  const missing = data.assets.filter((a) => a.status === 'skipped').length;
  if (missing)
    data.lost.push(
      missing === 1
        ? '1 file of the old site could not be copied.'
        : `${missing} files of the old site could not be copied.`,
    );
  const over = data.over?.length ?? 0;
  if (over)
    data.lost.push(
      `${over} more ${over === 1 ? 'page was' : 'pages were'} found. The free beta copies ${MAX_PAGES}; links to the others keep pointing at the old address.`,
    );
  data.problems = (await deps.core.checkDraft(job.siteId))
    .filter((f) => f.level === 'block')
    .slice(0, 20)
    .map((f) => `${f.path ? `${f.path}: ` : ''}${f.message}`);
  job.status = 'done';
}

/** One step of a copy. Safe to call again at any time: the page that shows the progress does. */
export async function stepCopy(accountId: string, jobId: string, deps: EngineDeps): Promise<Job> {
  const { core } = deps;
  const found = await core.transplant.getJob(accountId, jobId);
  if (!found) throw new CoreError('not_found', 'No such copy.');
  if ((await core.transplant.leaseJob(jobId)) === null) return found;
  // Read again under the lease: another step may have finished in between.
  const job = (await core.transplant.getJob(accountId, jobId))!;
  const before = structuredClone(job);
  try {
    if (job.status === 'rendering') await renderStep(job, deps);
    else if (job.status === 'assets') await assetStep(job, deps);
    else if (job.status === 'building') await buildStep(job, deps);
  } catch (e) {
    // The site is gone, over a limit or blocked: trying again cannot help.
    if (e instanceof CoreError) {
      await core.transplant.endJob(job, 'failed', e.message);
      await discardSite(core, job);
      return job;
    }
    // Keep what the step did not finish for the next call, but not forget the tries.
    for (const [i, p] of before.data.pages.entries()) p.tries = job.data.pages[i]?.tries;
    await core.transplant.saveJob(before);
    throw e;
  }
  await core.transplant.saveJob(job);
  if (job.status === 'done' || job.status === 'failed') await core.transplant.dropStage(job);
  if (job.status === 'failed') await discardSite(core, job);
  return job;
}
