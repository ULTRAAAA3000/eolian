import type { HttpProbe, Rule } from '../types';
import { hostOf, makeFix } from './helpers';

const TEMPORARY = new Set([302, 303, 307]);

function describeChain(p: HttpProbe): string[] {
  return p.chain.map((h) => `${h.status} ${h.url}${h.location ? ` -> ${h.location}` : ''}`);
}

export const d006: Rule = {
  id: 'D-006',
  title: 'www and apex redirects',
  weight: 8,
  evaluate(obs) {
    const { apexHttps: a, wwwHttps: w } = obs.http;
    const evidence = { apex: describeChain(a), www: describeChain(w) };

    const loop = [a, w].find(
      (p) => p.error?.kind === 'redirect_loop' || p.error?.kind === 'too_many_redirects',
    );
    if (loop) {
      return {
        status: 'failed',
        message: `Redirects from ${loop.start} never settle (${loop.error!.message}). Browsers will show "too many redirects".`,
        evidence,
        fix: makeFix(obs, `A redirect loop on ${loop.start}.`, [
          'Check the redirect rules in your host, CDN and any plugin/config for rules that redirect www <-> apex in both directions.',
          'Keep exactly one rule: redirect the non-canonical host to the canonical host.',
          'If a CDN proxy (e.g. Cloudflare) is in front, set SSL mode to "Full (strict)" so it does not redirect HTTP<->HTTPS endlessly.',
        ]),
      };
    }

    if (!a.final && !w.final) {
      return {
        status: 'skipped',
        message:
          'Neither the apex nor www could be reached over HTTPS, so redirects were not checked.',
        evidence,
      };
    }
    if (a.final && !w.final) {
      return {
        status: 'warning',
        message: `https://www.${obs.domain} does not respond${w.error ? ` (${w.error.message})` : ''}, while the apex works.`,
        evidence,
        fix: makeFix(obs, 'www does not work although the apex does.', [
          `Add a CNAME for "www" to ${obs.domain} (or your host's target), and add www.${obs.domain} as a domain in your hosting project so it gets a certificate.`,
          'Redirect www to the apex (or the reverse) with a permanent redirect.',
        ]),
      };
    }
    if (!a.final && w.final) {
      return {
        status: 'warning',
        message: `https://${obs.domain} does not respond${a.error ? ` (${a.error.message})` : ''}, while www works.`,
        evidence,
        fix: makeFix(obs, 'The apex does not work although www does.', [
          `Point the apex to your host (A record) and add ${obs.domain} as a domain in your hosting project.`,
          'Redirect the apex to www (or the reverse) with a permanent redirect.',
        ]),
      };
    }

    const aHost = hostOf(a.final!.url);
    const wHost = hostOf(w.final!.url);
    if (aHost !== wHost) {
      // Both versions serve content from their own hosts: duplicate site.
      return {
        status: 'warning',
        message: `Both ${obs.domain} and www.${obs.domain} serve pages without redirecting to each other. Search engines may treat them as duplicates.`,
        evidence,
        fix: makeFix(obs, 'www and apex both serve content without a canonical redirect.', [
          'Pick one canonical host (usually the apex, or www if your host recommends it).',
          'In your hosting settings, redirect the other host to it with a permanent (301/308) redirect.',
          'Use the canonical URL in sitemaps and <link rel="canonical">.',
        ]),
      };
    }

    // They converge to the same host. Check the redirects are permanent and short.
    const temp = [a, w].flatMap((p) =>
      p.chain.filter(
        (h) => TEMPORARY.has(h.status) && hostOf(h.url) !== hostOf(h.location ?? h.url),
      ),
    );
    if (temp.length) {
      return {
        status: 'warning',
        message:
          'The redirect between www and the apex is temporary (302/307). Use a permanent redirect so search engines consolidate the pages.',
        evidence,
        fix: makeFix(obs, 'www/apex redirect is temporary.', [
          'Change the redirect status to 301 or 308 in your host or CDN redirect settings.',
        ]),
      };
    }
    const longest = Math.max(a.chain.length, w.chain.length);
    if (longest > 3) {
      return {
        status: 'warning',
        message: `Visitors pass through ${longest - 1} redirects before reaching the page. Fewer is faster and better for SEO.`,
        evidence,
        fix: makeFix(obs, 'Too many chained redirects.', [
          'Redirect straight to the final URL, e.g. http://www -> https://apex in one step.',
        ]),
      };
    }
    return { status: 'passed', message: `www and the apex both end at ${aHost}.`, evidence };
  },
};
