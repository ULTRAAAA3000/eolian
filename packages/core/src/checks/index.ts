import {
  isCollectionPath,
  parseCollection,
  refErrors,
  validateCollection,
  type CollectionDoc,
} from '../collections';
import { canonFindings, jsonWords, visibleWords, type CanonView } from '../canon/checks';
import { withFilledPages } from '../canon/render';
import { dynamicSite } from '../dynamic';
import { complianceFindings } from '../legal/checks';
import { isTemplatePath } from '../pages-config';
import { parseTemplate, TemplateError } from '../template';
import { publicItems } from '../collections';
import { decodeEntities, startTags, stripTags } from '../html';
import { extensionOf } from '../paths';
import { analyzeAbuse, type AbuseContext } from './abuse';
import { translationFindings } from './i18n';

/** Publish checks (TZ section 8.2). Deterministic, no network, no AI. */

export type CheckLevel = 'block' | 'warn';

export interface Finding {
  code: string;
  level: CheckLevel;
  path?: string;
  message: string;
  /** What the agent should do about it. */
  fix?: string;
}

export interface CheckFile {
  path: string;
  size: number;
  bytes(): Promise<Uint8Array>;
}

export interface Limits {
  maxFiles: number;
  maxFileBytes: number;
  /** Pictures may be allowed to be larger than other files. */
  maxPictureBytes?: number;
  maxTotalBytes: number;
}

/** Free-tier defaults for the beta. Numbers are provisional (TZ 8.3, open question). */
export const DEFAULT_LIMITS: Limits = {
  maxFiles: 500,
  maxFileBytes: 5 * 1024 * 1024,
  maxTotalBytes: 50 * 1024 * 1024,
};

const HEAVY_IMAGE_BYTES = 1024 * 1024;
const IMAGE_EXT = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif']);
const DB_EXT = new Set(['sqlite', 'sqlite3', 'db', 'mdb']);
const TEXT_EXT = new Set(['html', 'htm', 'css', 'js', 'mjs', 'json', 'txt', 'xml', 'md', 'svg']);

/** Hosts whose scripts a site may load without being flagged (C-007). Grows with integrations. */
export const SCRIPT_ALLOWLIST = ['gladnod.com', 'visora.app'];

const SECRET_PATTERNS: [string, RegExp][] = [
  ['private key', /-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY-----/],
  ['AWS access key', /\bAKIA[0-9A-Z]{16}\b/],
  ['Stripe secret key', /\b[sr]k_(?:live|test)_[0-9a-zA-Z]{16,}\b/],
  ['GitHub token', /\bgh[pousr]_[0-9A-Za-z]{30,}\b/],
  ['Anthropic/OpenAI-style API key', /\bsk-(?:ant-|proj-)?[0-9A-Za-z_-]{32,}\b/],
  ['Slack token', /\bxox[abprs]-[0-9A-Za-z-]{10,}\b/],
  ['Cloudflare API token assignment', /CLOUDFLARE_API_TOKEN\s*[=:]\s*\S{20,}/],
];

const decoder = new TextDecoder('utf-8', { fatal: false });
const isHtml = (p: string) => ['html', 'htm'].includes(extensionOf(p));

/** Resolve a reference found in `fromPath` to a site path, or null for external/ignored refs. */
export function resolveRef(fromPath: string, ref: string): string | null {
  const raw = ref.trim();
  if (!raw || raw.startsWith('#')) return null;
  if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(raw)) return null; // http:, mailto:, tel:, data:, //cdn
  const clean = raw.split('#')[0]!.split('?')[0]!;
  if (!clean) return null;
  const baseDir = fromPath.includes('/') ? fromPath.slice(0, fromPath.lastIndexOf('/') + 1) : '';
  const joined = clean.startsWith('/') ? clean.slice(1) : baseDir + clean;
  const out: string[] = [];
  for (const seg of joined.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') out.pop();
    else out.push(decodeURIComponentSafe(seg));
  }
  return out.join('/');
}

function decodeURIComponentSafe(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/** A site path is served for these request paths (mirrors serve.ts candidate rules). */
function refExists(target: string, paths: Set<string>): boolean {
  if (target === '') return paths.has('index.html');
  // Sign-in pages of a closed part are made by the platform (circle).
  if (target === '_circle' || target.startsWith('_circle/')) return true;
  return paths.has(target) || paths.has(`${target}.html`) || paths.has(`${target}/index.html`);
}

const NOT_BLANK = /^\s*\S/;

/** The first <meta name="..."> of that name. */
const metaNamed = (html: string, name: string): string | undefined => {
  const re = new RegExp(`\\bname\\s*=\\s*["']${name}["']`, 'i');
  return startTags(html, 'meta').find((t) => re.test(t.tag))?.tag;
};

const attr = (tag: string, name: string): string | null => {
  const m = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag);
  return m ? (m[1] ?? m[2] ?? m[3] ?? '') : null;
};

function scanHtml(path: string, html: string, paths: Set<string>, out: Finding[], spa: boolean) {
  const broken = new Set<string>();
  for (const m of startTags(html, 'a|link|script|img|source|video|audio|iframe')) {
    const { tag } = m;
    const name = /^<([a-z]+)/i.exec(tag)![1]!.toLowerCase();
    const ref = attr(tag, name === 'a' || name === 'link' ? 'href' : 'src');
    if (ref === null) continue;

    if (
      /^(?:https?:)?\/\/(?:localhost|127\.|0\.0\.0\.0|\[::1\])|^file:|^[a-z]:[\\/]/i.test(
        ref.trim(),
      )
    ) {
      out.push({
        code: 'C-002',
        level: 'block',
        path,
        message: `Reference to a local address or path: ${ref}`,
        fix: 'Replace it with a relative path to a file inside the site.',
      });
      continue;
    }
    if (name === 'script' && /^(?:https?:)?\/\//i.test(ref.trim())) {
      const host = new URL(ref.trim().startsWith('//') ? `https:${ref.trim()}` : ref.trim())
        .hostname;
      if (!SCRIPT_ALLOWLIST.some((h) => host === h || host.endsWith(`.${h}`))) {
        out.push({
          code: 'C-007',
          level: 'block',
          path,
          message: `External script from ${host} is not on the allowlist.`,
          fix: 'Inline the logic, host the file in the site, or use an Eolian integration.',
        });
      }
      continue;
    }
    const target = resolveRef(path, ref);
    // A single-page app answers its own page links; missing files are still broken.
    const appRoute = spa && name === 'a' && !/\.[^/]*$/.test(target ?? '');
    if (target !== null && !appRoute && !refExists(target, paths)) broken.add(ref);
  }
  for (const ref of broken) {
    out.push({
      code: 'C-001',
      level: 'block',
      path,
      message: `Broken internal link or resource: ${ref}`,
      fix: 'Create the missing file or fix the path.',
    });
  }

  // CSS url(...) in inline styles is skipped on purpose; stylesheet files are scanned below.
  if (!startTags(html, 'title').some((t) => NOT_BLANK.test(html.slice(t.end, t.end + 500)))) {
    out.push({
      code: 'C-005',
      level: 'warn',
      path,
      message: 'Missing <title>.',
      fix: 'Add a descriptive <title>.',
    });
  }
  const desc = metaNamed(html, 'description');
  if (!desc || !(attr(desc, 'content') ?? '').trim()) {
    out.push({
      code: 'C-005',
      level: 'warn',
      path,
      message: 'Missing meta description.',
      fix: 'Add <meta name="description" content="...">.',
    });
  }
  const robots = metaNamed(html, 'robots');
  if (robots && /noindex/i.test(attr(robots, 'content') ?? '')) {
    out.push({
      code: 'C-008',
      level: 'warn',
      path,
      message: 'Page has noindex and will not appear in search.',
      fix: 'Remove noindex unless this page is meant to be private.',
    });
  }
}

function scanCss(path: string, css: string, paths: Set<string>, out: Finding[]) {
  const seen = new Set<string>();
  for (const m of css.matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)("'\s]*))\s*\)/gi)) {
    const ref = m[1] ?? m[2] ?? m[3] ?? '';
    const t = resolveRef(path, ref);
    if (t === null || seen.has(ref)) continue;
    seen.add(ref);
    if (!paths.has(t)) {
      out.push({
        code: 'C-001',
        level: 'block',
        path,
        message: `Broken resource in CSS: ${ref}`,
        fix: 'Create the missing file or fix the path.',
      });
    }
  }
}

const isMinified = (text: string) => text.split('\n').some((line) => line.length > 2000);

export async function runChecks(
  files: CheckFile[],
  limits: Limits = DEFAULT_LIMITS,
  abuse: AbuseContext = {},
  compliance: { cookieBanner?: boolean } = {},
  canon: CanonView | null = null,
): Promise<Finding[]> {
  const out: Finding[] = [];
  const pages: { path: string; html: string }[] = [];
  const paths = new Set(files.map((f) => f.path));
  const byPath = new Map(files.map((f) => [f.path, f]));
  // Pages built from collections: links to them are fine, and they are checked like any page.
  const built = await dynamicSite({
    siteName: 'Site',
    paths: [...paths],
    read: async (p) => {
      const f = byPath.get(p);
      return f ? decoder.decode(await f.bytes()) : '';
    },
  });
  for (const p of built.pages.keys()) paths.add(p);

  // C-010 limits
  const total = files.reduce((n, f) => n + f.size, 0);
  if (files.length > limits.maxFiles) {
    out.push({
      code: 'C-010',
      level: 'block',
      message: `Site has ${files.length} files; the limit is ${limits.maxFiles}.`,
      fix: 'Remove unused files.',
    });
  }
  if (total > limits.maxTotalBytes) {
    out.push({
      code: 'C-010',
      level: 'block',
      message: `Site is ${total} bytes; the limit is ${limits.maxTotalBytes}.`,
      fix: 'Remove or compress large files.',
    });
  }

  // C-009 site.json
  let spa = false;
  const siteJson = files.find((f) => f.path === 'site.json');
  if (siteJson) {
    const source = decoder.decode(await siteJson.bytes());
    const err = validateSiteJson(source);
    if (!err) spa = (JSON.parse(source) as { fallback?: unknown }).fallback === 'index.html';
    if (err) {
      out.push({
        code: 'C-009',
        level: 'block',
        path: 'site.json',
        message: err,
        fix: 'Fix site.json.',
      });
    }
  }

  // C-009 collections
  for (const f of files.filter((x) => isCollectionPath(x.path))) {
    const err = validateCollection(decoder.decode(await f.bytes()));
    if (err)
      out.push({
        code: 'C-009',
        level: 'block',
        path: f.path,
        message: err,
        fix: 'Fix the collection file or use the collection tools.',
      });
  }

  // C-013 links between collections
  const docs = new Map<string, CollectionDoc>();
  for (const f of files.filter((x) => isCollectionPath(x.path))) {
    const doc = parseCollection(decoder.decode(await f.bytes()));
    if (doc) docs.set(f.path.slice('collections/'.length, -'.json'.length), doc);
  }
  for (const e of refErrors(docs).slice(0, 10)) {
    out.push({
      code: 'C-013',
      level: 'block',
      path: `collections/${e.name}.json`,
      message: e.message,
      fix: 'Fix the id or add the missing item.',
    });
  }

  // C-012 templates and the pages made from them
  const templateProblem = (message: string, path?: string) =>
    out.push({
      code: 'C-012',
      level: 'block',
      ...(path ? { path } : {}),
      message,
      fix: 'Fix the template or the collection settings.',
    });
  for (const p of built.problems) templateProblem(p);
  for (const f of files.filter((x) => isTemplatePath(x.path))) {
    try {
      parseTemplate(decoder.decode(await f.bytes()));
    } catch (e) {
      if (!(e instanceof TemplateError)) throw e;
      templateProblem(e.message, f.path);
    }
  }
  if (!out.some((f) => f.code === 'C-012')) {
    const seen = new Set<string>();
    for (const page of built.pages.values()) {
      if (!isHtml(page.path)) continue;
      const found: Finding[] = [];
      scanHtml(page.path, await page.render(), paths, found, spa);
      // The same template mistake on every post is one finding, not hundreds.
      for (const f of found) {
        const key = `${f.code}|${page.template}|${f.message}`;
        if (!seen.has(key)) out.push(f);
        seen.add(key);
      }
    }
  }

  for (const f of files) {
    const ext = extensionOf(f.path);
    const cap = IMAGE_EXT.has(ext)
      ? (limits.maxPictureBytes ?? limits.maxFileBytes)
      : limits.maxFileBytes;
    if (f.size > cap) {
      out.push({
        code: 'C-010',
        level: 'block',
        path: f.path,
        message: `File is ${f.size} bytes; the per-file limit is ${cap}.`,
        fix: 'Compress or remove it.',
      });
      continue;
    }
    if (DB_EXT.has(ext)) {
      out.push({
        code: 'C-004',
        level: 'block',
        path: f.path,
        message: 'Database files must not be published.',
        fix: 'Remove it; use Eolian collections for structured data.',
      });
      continue;
    }
    if (IMAGE_EXT.has(ext) && f.size > HEAVY_IMAGE_BYTES) {
      out.push({
        code: 'C-006',
        level: 'warn',
        path: f.path,
        message: `Image is ${(f.size / 1024 / 1024).toFixed(1)} MB; pages will load slowly.`,
        fix: 'Resize and compress it (WebP/AVIF, under 1 MB).',
      });
    }
    if (!TEXT_EXT.has(ext)) continue;
    const text = decoder.decode(await f.bytes());

    for (const [label, re] of SECRET_PATTERNS) {
      if (re.test(text)) {
        out.push({
          code: 'C-003',
          level: 'block',
          path: f.path,
          message: `Looks like a secret (${label}).`,
          fix: 'Remove it and rotate the key. Secrets must never be in site files.',
        });
        break;
      }
    }
    // Forms and embeds in templates end up on pages, so they count for the EU basics too.
    if (isHtml(f.path)) pages.push({ path: f.path, html: text });
    // Templates are checked through the pages they produce.
    if (isTemplatePath(f.path)) continue;
    if (isHtml(f.path)) scanHtml(f.path, text, paths, out, spa);
    else if (ext === 'css') scanCss(f.path, text, paths, out);
    if (
      !isHtml(f.path) &&
      ext !== 'json' &&
      /(?:localhost|127\.0\.0\.1)(?::\d+)?\//i.test(text) &&
      ext !== 'md' &&
      ext !== 'txt'
    ) {
      // Libraries inside a bundle carry localhost defaults the owner cannot edit out, so a
      // minified file only gets a warning.
      out.push({
        code: 'C-002',
        level: isMinified(text) ? 'warn' : 'block',
        path: f.path,
        message: 'Reference to localhost.',
        fix: 'Use relative paths or the production URL.',
      });
    }
  }

  // C-014..C-016 EU basics (warnings)
  out.push(...complianceFindings(pages, paths, compliance.cookieBanner ?? false));
  out.push(...(await translationFindings(files, resolveRef)));

  // C-018..C-022 the owner's facts and rules (canon)
  if (canon) out.push(...(await canonOf(files, built.pages, canon)));

  // C-011 abuse: phishing and credential theft. Silent review signals are handled elsewhere.
  const { blockers } = await analyzeAbuse(
    canon ? withFilledPages(files, canon.doc, canon.now) : files,
    abuse,
  );
  for (const b of blockers) {
    const claimFirst = b.code === 'password_field' || b.code === 'card_field';
    out.push({
      code: 'C-011',
      level: 'block',
      path: b.path,
      message: claimFirst
        ? `${b.detail} Unclaimed sites cannot ask visitors for passwords or card data.`
        : b.detail,
      fix: claimFirst
        ? 'Remove the field, or have the owner claim the site first (site_claim_link).'
        : 'Remove it. Sites must not collect secrets or imitate another company.',
    });
  }
  return out;
}

/** Every page and every other public word of the site, for the owner's rules. */
async function canonOf(
  files: CheckFile[],
  built: Awaited<ReturnType<typeof dynamicSite>>['pages'],
  view: CanonView,
): Promise<Finding[]> {
  const pages: { path: string; html: string }[] = [];
  const texts: { path: string; text: string }[] = [];
  for (const f of files) {
    if (isTemplatePath(f.path)) continue;
    const ext = extensionOf(f.path);
    if (isCollectionPath(f.path)) {
      const doc = parseCollection(decoder.decode(await f.bytes()));
      texts.push({ path: f.path, text: jsonWords(publicItems(doc?.items ?? [])) });
    } else if (f.path === 'site.json') {
      try {
        const json = JSON.parse(decoder.decode(await f.bytes())) as Record<string, unknown>;
        texts.push({ path: f.path, text: jsonWords([json.name, json.description, json.business]) });
      } catch {
        // C-009 reports it.
      }
    } else if (isHtml(f.path)) {
      pages.push({ path: f.path, html: decoder.decode(await f.bytes()) });
    } else if (ext === 'txt' || ext === 'md') {
      texts.push({ path: f.path, text: decoder.decode(await f.bytes()) });
    } else if (ext === 'svg') {
      texts.push({ path: f.path, text: visibleWords(decoder.decode(await f.bytes())) });
    } else if (ext === 'xml') {
      const feed = decoder.decode(await f.bytes()).replace(/<!\[CDATA\[|\]\]>/g, ' ');
      texts.push({ path: f.path, text: decodeEntities(stripTags(feed)) });
    }
  }
  for (const page of built.values()) {
    if (isHtml(page.path)) pages.push({ path: page.path, html: await page.render() });
  }
  return canonFindings({ pages, texts }, view);
}

export function validateSiteJson(text: string): string | null {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return 'site.json is not valid JSON.';
  }
  if (typeof v !== 'object' || v === null || Array.isArray(v))
    return 'site.json must be an object.';
  const o = v as Record<string, unknown>;
  if (typeof o.name !== 'string' || !o.name.trim()) return 'site.json needs a non-empty "name".';
  if (
    o.lang !== undefined &&
    (typeof o.lang !== 'string' || !/^[a-z]{2,3}(-[A-Za-z0-9]+)*$/.test(o.lang))
  ) {
    return 'site.json "lang" must be a language tag like "en" or "pt-BR".';
  }
  return null;
}

export const hasBlockers = (f: Finding[]) => f.some((x) => x.level === 'block');
