import type { HttpFinal, HttpObservation, HttpProbe } from '../types';
import { safeFetch, type SafeFetchDeps } from '../ssrf';

const KEEP_HEADERS = [
  'server',
  'x-robots-tag',
  'x-vercel-id',
  'x-vercel-error',
  'x-nf-request-id',
  'x-served-by',
  'x-github-request-id',
  'x-powered-by',
  'cf-ray',
  'via',
  'content-type',
  'strict-transport-security',
];

/** Extracts the merged content of <meta name="robots|googlebot"> tags. */
export function extractMetaRobots(html: string): string | undefined {
  const values: string[] = [];
  // Past the last ">" no tag can end; looking there would cost the square of its length.
  const closed = html.slice(0, html.lastIndexOf('>') + 1);
  for (const tag of closed.match(/<meta\b[^>]*>/gi) ?? []) {
    const name = /\bname\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(tag);
    const nameVal = (name?.[1] ?? name?.[2] ?? name?.[3] ?? '').toLowerCase();
    if (nameVal !== 'robots' && nameVal !== 'googlebot') continue;
    const content = /\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(tag);
    const v = content?.[1] ?? content?.[2] ?? content?.[3];
    if (v) values.push(v.toLowerCase().trim());
  }
  return values.length ? values.join(', ') : undefined;
}

/** True when a robots directive string blocks indexing. */
export function hasNoindex(directive: string | undefined): boolean {
  if (!directive) return false;
  return /(^|[\s,:])(noindex|none)(?=$|[\s,])/i.test(directive);
}

export async function probe(url: string, deps: SafeFetchDeps): Promise<HttpProbe> {
  const res = await safeFetch(url, deps);
  const out: HttpProbe = { start: url, chain: res.hops.map((h) => ({ ...h })) };
  if (res.error) out.error = res.error;
  if (res.final) {
    const headers: Record<string, string> = {};
    for (const k of KEEP_HEADERS) {
      const v = res.final.headers.get(k);
      if (v) headers[k] = v.slice(0, 300);
    }
    const isHtml =
      /html/i.test(headers['content-type'] ?? '') || res.final.body.trimStart().startsWith('<');
    const final: HttpFinal = {
      url: res.final.url,
      status: res.final.status,
      headers,
      bodySnippet: res.final.body.slice(0, 2048),
    };
    if (headers['x-robots-tag']) final.robotsHeader = headers['x-robots-tag'].toLowerCase();
    const meta = isHtml ? extractMetaRobots(res.final.body) : undefined;
    if (meta) final.robotsMeta = meta;
    out.final = final;
  }
  return out;
}

export async function observeHttp(domain: string, deps: SafeFetchDeps): Promise<HttpObservation> {
  const [apexHttp, apexHttps, wwwHttp, wwwHttps] = await Promise.all([
    probe(`http://${domain}/`, deps),
    probe(`https://${domain}/`, deps),
    probe(`http://www.${domain}/`, deps),
    probe(`https://www.${domain}/`, deps),
  ]);
  return { apexHttp, apexHttps, wwwHttp, wwwHttps };
}
