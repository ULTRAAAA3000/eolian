import { CoreError } from './errors';
import { upToLastTag } from './html';
import type { Runtime, SqlDatabase } from './ports';

/**
 * Scripts an extension asks the platform to load first in the `<head>` of a site's pages
 * (for example a cookie banner). They are added when a page is served, not written into the
 * site's files: an agent rewriting the site cannot drop them by accident, a rollback keeps
 * them, and disconnecting the extension removes them at once.
 */
export interface HeadScript {
  extensionId: string;
  src: string;
}

const EXT_ID = /^[a-z][a-z0-9-]{1,30}$/;
const MAX_PER_SITE = 5;
const SRC_RE = /^https:\/\/[a-z0-9.-]+(:\d+)?\/[A-Za-z0-9._~\-/%+]*$/i;

export function createHeadScripts(db: SqlDatabase, rt: Runtime) {
  async function setHeadScript(siteId: string, extensionId: string, src: string): Promise<void> {
    if (!EXT_ID.test(extensionId)) throw new CoreError('invalid', 'Unknown extension id.');
    if (src.length > 300 || !SRC_RE.test(src)) {
      throw new CoreError('invalid', 'The script address must be a plain https URL.');
    }
    const others = await db
      .prepare(
        `SELECT COUNT(*) AS n FROM site_head_scripts WHERE site_id = ?1 AND extension_id != ?2`,
      )
      .bind(siteId, extensionId)
      .first<{ n: number }>();
    if ((others?.n ?? 0) >= MAX_PER_SITE) {
      throw new CoreError('limit', `A site can load at most ${MAX_PER_SITE} extension scripts.`);
    }
    await db
      .prepare(
        `INSERT INTO site_head_scripts (site_id, extension_id, src, created_at) VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT (site_id, extension_id) DO UPDATE SET src = ?3`,
      )
      .bind(siteId, extensionId, src, rt.now())
      .run();
  }

  async function removeHeadScript(siteId: string, extensionId: string): Promise<boolean> {
    const r = await db
      .prepare(`DELETE FROM site_head_scripts WHERE site_id = ?1 AND extension_id = ?2`)
      .bind(siteId, extensionId)
      .run();
    return (r.meta?.changes ?? 0) > 0;
  }

  async function headScriptsOf(siteId: string): Promise<HeadScript[]> {
    const { results } = await db
      .prepare(
        `SELECT extension_id, src FROM site_head_scripts WHERE site_id = ?1 ORDER BY created_at, extension_id`,
      )
      .bind(siteId)
      .all<{ extension_id: string; src: string }>();
    return results.map((r) => ({ extensionId: r.extension_id, src: r.src }));
  }

  return { setHeadScript, removeHeadScript, headScriptsOf };
}

/** The booking and quote widgets draw after the page: it must never delay it. A cookie banner must run first. */
const DEFERRED = new Set(['slot', 'quote']);

const tag = (s: HeadScript) =>
  `<script src="${s.src}" data-eolian-ext="${s.extensionId}"${DEFERRED.has(s.extensionId) ? ' defer' : ''}></script>`;

/** Put the scripts first inside `<head>` (else after `<html>`, else at the very top). Pure. */
export function injectHeadScripts(html: string, scripts: HeadScript[]): string {
  if (scripts.length === 0) return html;
  const tags = scripts.map(tag).join('');
  const closed = upToLastTag(html);
  const head = /<head(\s[^>]*)?>/i.exec(closed);
  if (head) {
    const at = head.index + head[0].length;
    return html.slice(0, at) + tags + html.slice(at);
  }
  const root = /<html(\s[^>]*)?>/i.exec(closed);
  if (root) {
    const at = root.index + root[0].length;
    return html.slice(0, at) + tags + html.slice(at);
  }
  const doctype = /^\s*<!doctype[^>]*>/i.exec(html);
  const at = doctype ? doctype[0].length : 0;
  return html.slice(0, at) + tags + html.slice(at);
}
