import type { AiObservation, HttpObservation } from '../types';
import { safeFetch, type SafeFetchDeps } from '../ssrf';

const MAX_ROBOTS = 64 * 1024;

/** Text a crawler that runs no scripts can read. */
function visibleText(html: string): string {
  return html
    .replace(/<!--[\s\S]*?(?:-->|$)/g, ' ')
    .replace(/<(script|style|noscript|template|svg|head)\b[\s\S]*?(?:<\/\1\s*>|$)/gi, ' ')
    .replace(/<[^<>]*>/g, ' ')
    .replace(/&[#a-z0-9]+;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function typesOf(node: unknown, out: Set<string>, depth = 0): void {
  if (depth > 6 || typeof node !== 'object' || node === null) return;
  if (Array.isArray(node)) {
    for (const n of node) typesOf(n, out, depth + 1);
    return;
  }
  const o = node as Record<string, unknown>;
  for (const t of Array.isArray(o['@type']) ? o['@type'] : [o['@type']]) {
    if (typeof t === 'string') out.add(t.slice(0, 60));
  }
  for (const v of Object.values(o)) typesOf(v, out, depth + 1);
}

export function summarizeHome(
  html: string,
  truncated: boolean,
): NonNullable<AiObservation['home']> {
  const types = new Set<string>();
  let invalid = 0;
  // Only up to the last closing tag: an unclosed block would be searched from every start.
  const lastClose = [...html.matchAll(/<\/script\s*>/gi)].at(-1);
  const scripts = lastClose ? html.slice(0, lastClose.index + lastClose[0].length) : '';
  for (const m of scripts.matchAll(
    /<script\b[^<>]*type\s*=\s*["']?application\/ld\+json["']?[^<>]*>([\s\S]*?)<\/script\s*>/gi,
  )) {
    try {
      typesOf(JSON.parse(m[1]!), types);
    } catch {
      invalid++;
    }
  }
  const description = (html.match(/<meta\b[^<>]*>/gi) ?? [])
    .filter((t) => /\bname\s*=\s*["']?description\b/i.test(t))
    .map((t) => /\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(t))
    .map((m) => (m?.[1] ?? m?.[2] ?? '').trim())[0];
  return {
    title: (/<title[^<>]*>([^<]*)/i.exec(html)?.[1] ?? '').trim().slice(0, 200),
    description: (description ?? '').slice(0, 300),
    jsonLdTypes: [...types].slice(0, 30),
    jsonLdInvalid: invalid,
    textLength: visibleText(html).length,
    // Data blocks (JSON-LD, state) are not code and do not render anything.
    scripts: (html.match(/<script\b[^<>]*>/gi) ?? []).filter((t) => !/json/i.test(t)).length,
    truncated,
  };
}

/** robots.txt, llms.txt, the Markdown answer and the home page, as an AI crawler sees them. */
export async function observeAi(
  http: HttpObservation,
  deps: SafeFetchDeps,
): Promise<AiObservation> {
  const page = [http.apexHttps, http.wwwHttps, http.apexHttp, http.wwwHttp].find(
    (p) => p.final && p.final.status >= 200 && p.final.status < 300,
  )?.final;
  if (!page) return {};
  const origin = new URL(page.url).origin;
  const get = (path: string, accept: string) =>
    safeFetch(`${origin}${path}`, { ...deps, headers: { accept } });

  const [robots, llms, markdown, home] = await Promise.all([
    get('/robots.txt', 'text/plain,*/*;q=0.5'),
    get('/llms.txt', 'text/plain,*/*;q=0.5'),
    safeFetch(page.url, { ...deps, headers: { accept: 'text/markdown, text/html;q=0.8' } }),
    safeFetch(page.url, deps),
  ]);

  const out: AiObservation = { origin };
  /** A text file counts when it is not an HTML page served in its place (SPA fallbacks). */
  const textFile = (r: typeof robots) => {
    const f = r.final;
    if (!f || (f.status >= 500 && f.status !== 501)) return undefined;
    const ok =
      f.status === 200 &&
      !/html/i.test(f.headers.get('content-type') ?? '') &&
      !f.body.trimStart().startsWith('<');
    return { found: ok, text: ok ? f.body.slice(0, MAX_ROBOTS) : '' };
  };
  const r = textFile(robots);
  if (r) out.robots = r;
  const l = textFile(llms);
  if (l) out.llms = { found: l.found && l.text.trim().length > 0 };
  if (markdown.final?.status === 200) {
    out.markdown = {
      served: /^text\/markdown/i.test(markdown.final.headers.get('content-type') ?? ''),
    };
  }
  const h = home.final;
  if (h && h.status === 200) {
    const size = new TextEncoder().encode(h.body).length;
    out.home = summarizeHome(h.body, size >= (deps.limits?.maxBytes ?? 256 * 1024) - 4);
  }
  return out;
}
