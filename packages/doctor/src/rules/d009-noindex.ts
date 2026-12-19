import { hasNoindex } from '../observe/http';
import type { Rule } from '../types';
import { makeFix } from './helpers';

export const d009: Rule = {
  id: 'D-009',
  title: 'Search engine indexing (noindex)',
  weight: 10,
  evaluate(obs) {
    const probes = [obs.http.apexHttps, obs.http.wwwHttps].filter(
      (p) => p.final && p.final.status < 400,
    );
    if (probes.length === 0)
      return {
        status: 'skipped',
        message: 'No page was reachable, so indexing directives were not checked.',
      };

    const hits: { url: string; source: 'header' | 'meta'; value: string }[] = [];
    for (const p of probes) {
      const f = p.final!;
      if (hasNoindex(f.robotsHeader))
        hits.push({ url: f.url, source: 'header', value: f.robotsHeader! });
      if (hasNoindex(f.robotsMeta)) hits.push({ url: f.url, source: 'meta', value: f.robotsMeta! });
    }
    const unique = hits.filter(
      (h, i) => hits.findIndex((x) => x.url === h.url && x.source === h.source) === i,
    );
    if (unique.length === 0)
      return { status: 'passed', message: 'No noindex directive found on the home page.' };

    const where = unique
      .map((h) => (h.source === 'header' ? 'X-Robots-Tag HTTP header' : '<meta name="robots"> tag'))
      .join(' and ');
    return {
      status: 'failed',
      message: `The home page tells search engines not to index it (${where}: "${unique[0]!.value}"). It will not appear in Google.`,
      evidence: { hits: unique },
      fix: makeFix(obs, `The home page of ${obs.domain} has a noindex directive (${where}).`, [
        unique.some((h) => h.source === 'meta')
          ? 'Remove `noindex` from the <meta name="robots"> tag in your page template or SEO plugin (e.g. WordPress "Discourage search engines", a staging flag, or a framework metadata setting).'
          : 'Remove the X-Robots-Tag: noindex header from your server, CDN or hosting config (headers/redirect rules, e.g. vercel.json, netlify.toml, nginx).',
        'Check that staging/preview settings were not copied to production.',
        'Afterwards request re-indexing in Google Search Console.',
      ]),
    };
  },
};
