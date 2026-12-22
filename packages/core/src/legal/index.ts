import type { Core } from '../core';
import { attrOf, parseHtml, splice, walk, type Element } from '../html';
import { readSiteInfo } from '../geo/info';
import type { DraftOp, Site } from '../types';
import { detectFeatures, type SiteFeatures } from './detect';
import { LEGAL_FIELDS, missingFacts, readLegalFacts, type LegalFacts } from './facts';
import { footerLinks, legalPage, LEGAL_PATHS, type LegalPath } from './pages';
import { legalLang, type LegalLang } from './text';

export { detectFeatures, type SiteFeatures, type Service } from './detect';
export { LEGAL_FIELDS, missingFacts, readLegalFacts, type LegalFacts } from './facts';
export { LEGAL_PATHS, type LegalPath } from './pages';

const MARKER = /<meta name="eolian-legal" content="([a-z0-9]+)">\n/;
/** How many pages of a site are read to see what it does. */
const MAX_READ = 60;

/** FNV-1a. Only tells "did someone change this file since it was generated". */
function fingerprint(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(36);
}

const sign = (html: string) =>
  html.replace('<head>\n', `<head>\n<meta name="eolian-legal" content="${fingerprint(html)}">\n`);

/** True when the file is exactly as this module wrote it: nobody edited it. */
export function isUntouched(html: string): boolean {
  const m = MARKER.exec(html);
  return !!m && fingerprint(html.replace(MARKER, '')) === m[1];
}

/** The text of a generated page without its date and draft notice, to see if anything changed. */
const substance = (html: string) =>
  html
    .replace(MARKER, '')
    .replace(/<p data-eolian-date>[^<]*<\/p>/, '')
    .replace(/<p class="legal-draft" data-eolian-draft>[^<]*<\/p>\n/, '');

export interface LegalStatus {
  facts: LegalFacts;
  features: SiteFeatures;
  lang: LegalLang;
  /** Legal pages the draft has now. */
  pages: { path: LegalPath; generated: boolean; draftNotice: boolean; todo: boolean }[];
}

async function survey(core: Core, site: Site) {
  const files = await core.listFiles(site.id, 'draft');
  const td = new TextDecoder();
  const read = async (path: string) => td.decode(await core.readFile(site.id, path, 'draft'));
  const all = files.map((f) => f.path);
  // Templates included: their forms, embeds and footers end up on the pages built from them.
  const htmlPaths = all.filter((p) => /\.html?$/i.test(p));
  const contents = new Map<string, string>();
  for (const p of htmlPaths.slice(0, MAX_READ)) contents.set(p, await read(p));
  const styles: string[] = [];
  for (const p of all.filter((x) => x.endsWith('.css')).slice(0, 10)) styles.push(await read(p));
  const siteJson = all.includes('site.json') ? await read('site.json') : null;
  const features = detectFeatures(
    [...contents].filter(([p]) => !(LEGAL_PATHS as readonly string[]).includes(p)).map((c) => c[1]),
    styles,
    await core.headScriptsOf(site.id),
  );
  // Closed places count also when no page links to the sign-in yet.
  if ((await core.circle.get(site.id))?.config.areas.length) features.members = true;
  const settings = await core.getFormSettings(site.id);
  features.formMail = settings.notifyEmail;
  if (settings.webhookUrl) features.webhookHost = new URL(settings.webhookUrl).hostname;
  return { all, contents, siteJson, features };
}

export async function legalStatus(core: Core, site: Site): Promise<LegalStatus> {
  const s = await survey(core, site);
  return {
    facts: readLegalFacts(s.siteJson),
    features: s.features,
    lang: legalLang(readSiteInfo(s.siteJson, site.name).lang),
    pages: LEGAL_PATHS.filter((p) => s.contents.has(p)).map((path) => {
      const html = s.contents.get(path)!;
      return {
        path,
        generated: isUntouched(html),
        draftNotice: html.includes('data-eolian-draft'),
        todo: html.includes('data-eolian-todo'),
      };
    }),
  };
}

function homeStylesheets(home: string | undefined): string[] {
  const out: string[] = [];
  if (!home) return out;
  walk(parseHtml(home), (el) => {
    const href = attrOf(el, 'href');
    if (el.name === 'link' && /(^|\s)stylesheet(\s|$)/i.test(attrOf(el, 'rel') ?? '') && href) {
      // Legal pages sit at the root, so a relative address of the home page works as it is.
      out.push(href);
    }
    return el.name !== 'svg';
  });
  return out.slice(0, 5);
}

/** Adds the three links to the last <footer> of a page. Null when nothing changes. */
function linkFooter(html: string, lang: LegalLang): string | null {
  let footer: Element | null = null;
  walk(parseHtml(html), (el) => {
    if (el.name === 'footer') footer = el;
    return el.name !== 'svg';
  });
  const f = footer as Element | null;
  if (!f || html.includes('data-eolian-legal') || /href=["'][^"']*\bprivacy\b/i.test(html)) {
    return null;
  }
  return splice(html, [
    {
      start: f.closeStart,
      end: f.closeStart,
      text: `<p data-eolian-legal>${footerLinks(lang)}</p>\n`,
    },
  ]);
}

export interface LegalResult {
  /** Pages written to the draft. */
  written: LegalPath[];
  /** Pages that already said the same. */
  unchanged: LegalPath[];
  /** Pages with the same name that were written or edited by hand: left as they are. */
  kept: LegalPath[];
  /** Pages that got links to the legal pages in their footer. */
  linked: string[];
  missing: { key: string; label: string }[];
  features: SiteFeatures;
}

/**
 * Writes (or refreshes) privacy, cookie and imprint pages into the site's draft from the facts in
 * site.json and from what the pages do. Nothing goes live: the owner publishes as usual.
 */
export async function writeLegalPages(
  core: Core,
  site: Site,
  input: {
    facts?: Partial<LegalFacts>;
    /** Replace pages that were edited by hand. */
    overwrite?: boolean;
    reviewed?: boolean;
    now?: number;
  } = {},
): Promise<LegalResult> {
  const s = await survey(core, site);
  const ops: DraftOp[] = [];
  const enc = new TextEncoder();
  let siteJson = s.siteJson;

  const given = Object.entries(input.facts ?? {}).filter(([k]) =>
    LEGAL_FIELDS.some((f) => f.key === k),
  );
  if (given.length) {
    let o: Record<string, unknown> = { name: site.name };
    if (siteJson) {
      try {
        o = JSON.parse(siteJson) as Record<string, unknown>;
      } catch {
        o = {};
      }
    }
    if (typeof o.name === 'string') {
      const legal = { ...(o.legal as Record<string, unknown> | undefined) };
      for (const [k, v] of given) {
        const clean = String(v ?? '')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 300);
        if (clean) legal[k] = clean;
        else delete legal[k];
      }
      const next = `${JSON.stringify({ ...o, legal }, null, 2)}\n`;
      if (JSON.stringify(o.legal ?? {}) !== JSON.stringify(legal)) {
        ops.push({ path: 'site.json', content: enc.encode(next) });
        siteJson = next;
      }
    }
  }

  const facts = readLegalFacts(siteJson);
  const info = readSiteInfo(siteJson, site.name);
  const lang = legalLang(info.lang);
  const page = {
    facts,
    features: s.features,
    lang,
    siteName: info.name,
    date: new Date(input.now ?? Date.now()).toISOString().slice(0, 10),
    reviewed: input.reviewed ?? false,
    stylesheets: homeStylesheets(s.contents.get('index.html')),
  };

  const written: LegalPath[] = [];
  const unchanged: LegalPath[] = [];
  const kept: LegalPath[] = [];
  for (const path of LEGAL_PATHS) {
    const old = s.contents.get(path);
    const next = sign(legalPage(path, page));
    if (old !== undefined && !input.overwrite && !isUntouched(old)) {
      kept.push(path);
    } else if (
      old !== undefined &&
      substance(old) === substance(next) &&
      // Marking as read removes the notice; an agent running this again must not bring it back.
      !(input.reviewed && old.includes('data-eolian-draft'))
    ) {
      unchanged.push(path);
    } else {
      ops.push({ path, content: enc.encode(next) });
      written.push(path);
    }
  }

  const linked: string[] = [];
  for (const [path, html] of s.contents) {
    if ((LEGAL_PATHS as readonly string[]).includes(path)) continue;
    const next = linkFooter(html, lang);
    if (next !== null) {
      ops.push({ path, content: enc.encode(next) });
      linked.push(path);
    }
  }

  for (let i = 0; i < ops.length; i += 100) await core.writeDraft(site.id, ops.slice(i, i + 100));
  return { written, unchanged, kept, linked, missing: missingFacts(facts), features: s.features };
}
