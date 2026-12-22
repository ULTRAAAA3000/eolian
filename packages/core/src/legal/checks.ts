import type { Finding } from '../checks';
import { detectFeatures } from './detect';
import { LEGAL_PATHS } from './pages';

/**
 * EU basics, as warnings only: they never block a publish. They say what is visibly missing,
 * not that a site complies with the law.
 */
export function complianceFindings(
  pages: { path: string; html: string }[],
  paths: Set<string>,
  cookieBanner: boolean,
): Finding[] {
  const out: Finding[] = [];
  const legal = LEGAL_PATHS as readonly string[];
  const features = detectFeatures(
    pages.filter((p) => !legal.includes(p.path)).map((p) => p.html),
    [],
    cookieBanner ? [{ extensionId: 'gladnod' }] : [],
  );

  const hasPrivacy =
    paths.has('privacy.html') ||
    paths.has('privacy/index.html') ||
    pages.some((p) => /href\s*=\s*["'][^"']*(privacy|gdpr|osobni|datenschutz)/i.test(p.html));
  if (features.hasForms && !hasPrivacy) {
    out.push({
      code: 'C-014',
      level: 'warn',
      message: 'The site collects form messages but has no privacy policy.',
      fix: 'Draft one with legal_pages, then have the owner check it.',
    });
  }
  for (const p of pages) {
    if (!legal.includes(p.path)) continue;
    const todo = p.html.includes('data-eolian-todo');
    if (todo || p.html.includes('data-eolian-draft')) {
      out.push({
        code: 'C-015',
        level: 'warn',
        path: p.path,
        message: todo
          ? 'This legal page still has gaps marked "[Add: ...]".'
          : 'This legal page is still marked as a draft.',
        fix: todo
          ? 'Ask the owner for the missing details and run legal_pages with them.'
          : 'The owner checks the text and removes the notice in the dashboard (Legal pages).',
      });
    }
  }
  const optional = features.services.filter((s) => s.consent);
  if (optional.length && !cookieBanner) {
    out.push({
      code: 'C-016',
      level: 'warn',
      message: `${optional.map((s) => s.name).join(', ')} can set cookies and the site has no cookie banner.`,
      fix: 'The owner can add the Gladnod banner in the dashboard (Extensions), or remove the embed.',
    });
  }
  return out;
}
