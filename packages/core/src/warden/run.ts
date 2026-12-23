/** Warden over the files of a site: what the publish checks and the screen both look at. */
import { isCollectionPath } from '../collections';
import type { Finding } from '../checks';
import { dynamicSite } from '../dynamic';
import { isTemplatePath } from '../pages-config';
import { extensionOf } from '../paths';
import { TemplateError } from '../template';
import { siteSignals, buildReport } from './engine';
import type { SiteSignals } from './rules';
import type { WardenSite } from './store';
import type { Report } from './types';

export interface RunFile {
  path: string;
  text(): Promise<string>;
}

/** A site has at most 500 files; pages built from collections stop here too. */
const MAX_PAGES = 500;

const isHtml = (p: string) => ['html', 'htm'].includes(extensionOf(p));

export function legalOf(siteJson: string): SiteSignals['legal'] {
  try {
    const legal = (JSON.parse(siteJson) as { legal?: unknown }).legal;
    if (!legal || typeof legal !== 'object') return {};
    const get = (k: string) => {
      const v = (legal as Record<string, unknown>)[k];
      return typeof v === 'string' ? v : undefined;
    };
    return {
      name: get('name'),
      address: get('address'),
      email: get('email'),
      phone: get('phone'),
    };
  } catch {
    return {};
  }
}

export async function signalsOf(
  files: RunFile[],
  headScripts: { extensionId: string }[],
  /** A page as visitors get it: the values of facts put in. */
  shown: (html: string) => string = (html) => html,
): Promise<SiteSignals> {
  const byPath = new Map(files.map((f) => [f.path, f]));
  const pages: { path: string; html: string }[] = [];
  for (const f of files) {
    if (!isHtml(f.path) || isTemplatePath(f.path) || pages.length >= MAX_PAGES) continue;
    pages.push({ path: f.path, html: shown(await f.text()) });
  }
  if (files.some((f) => isCollectionPath(f.path))) {
    const built = await dynamicSite({
      siteName: 'Site',
      paths: files.map((f) => f.path),
      read: async (p) => (await byPath.get(p)?.text()) ?? '',
    });
    for (const page of built.pages.values()) {
      if (!isHtml(page.path) || pages.length >= MAX_PAGES) continue;
      try {
        pages.push({ path: page.path, html: shown(await page.render()) });
      } catch (e) {
        // A broken template is reported, and blocked, by the publish checks themselves.
        if (!(e instanceof TemplateError)) throw e;
      }
    }
  }
  const styles: string[] = [];
  for (const f of files) if (extensionOf(f.path) === 'css') styles.push(await f.text());
  const json = byPath.get('site.json');
  return siteSignals({
    pages,
    styles,
    headScripts,
    legal: json ? legalOf(await json.text()) : {},
  });
}

export function reportOf(signals: SiteSignals, state: WardenSite, now: number): Report {
  return buildReport(signals, {
    passport: state.passport,
    answers: state.answers,
    blockers: state.blockers,
    now,
  });
}

/** What the publish checks say. Questions and hints stay on the Warden screen. */
export function wardenFindings(report: Report, blockers: string[] = []): Finding[] {
  const found: Finding[] = report.items
    .filter((i) => i.state === 'violated')
    .map((i) => ({
      code: 'C-026',
      level: i.blocking ? ('block' as const) : ('warn' as const),
      ...(i.paths[0] ? { path: i.paths[0] } : {}),
      message: `Warden (monitoring, not legal advice): ${i.title}. ${i.detail}${
        i.stale ? ' Its sources were not re-checked for over 4 months: a hint only.' : ''
      }${i.blocking ? ' The owner chose to block publishing on this.' : ''}`,
      fix: i.fix,
    }));
  // Something Warden cannot read must not be a way around what the owner chose to block.
  if (report.unread.length)
    found.push(unreadable(blockers, `it could not read ${report.unread.slice(0, 5).join(', ')}`));
  return found;
}

/** Warden itself failed. Publishing goes on, unless the owner made something block. */
export function unreadable(blockers: string[], what: string): Finding {
  return {
    code: 'C-026',
    level: blockers.length ? 'block' : 'warn',
    message: `Warden (monitoring, not legal advice): ${what}, so some points were not checked.${
      blockers.length ? ' The owner chose to block publishing on some of them.' : ''
    }`,
    fix: 'Make the page simpler: fewer elements inside each other.',
  };
}
