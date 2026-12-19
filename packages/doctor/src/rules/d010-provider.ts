import type { Rule } from '../types';
import { makeFix } from './helpers';
import { detectProviders } from './providers';

export const d010: Rule = {
  id: 'D-010',
  title: 'Hosting provider setup (Vercel / Netlify)',
  weight: 8,
  evaluate(obs) {
    const found = detectProviders(obs);
    if (found.length === 0) {
      return { status: 'skipped', message: 'No Vercel or Netlify hosting detected.' };
    }
    const names = found.map((f) => f.provider.name).join(' and ');
    const evidence = {
      providers: found.map((f) => ({ id: f.provider.id, apex: f.apex, www: f.www, via: f.via })),
    };

    // 1. Provider says the domain is not attached to any project.
    for (const probe of [obs.http.apexHttps, obs.http.wwwHttps, obs.http.apexHttp]) {
      const f = probe.final;
      if (!f) continue;
      const vErr = f.headers['x-vercel-error'];
      if (vErr && f.status >= 400) {
        return {
          status: 'failed',
          message: `DNS points to Vercel, but Vercel answers with ${vErr} (HTTP ${f.status}). The domain is not attached to a live deployment.`,
          evidence: { ...evidence, vercelError: vErr },
          fix: makeFix(obs, `Vercel returns ${vErr} for ${obs.domain}.`, [
            'Open the Vercel project > Settings > Domains and add this exact domain (apex and www separately).',
            'Make sure the project has a Production deployment and that the domain is assigned to Production, not a preview branch.',
            'Check that the domain is not attached to a different project or team.',
          ]),
        };
      }
      if (
        /netlify/i.test(f.headers['server'] ?? '') &&
        f.status === 404 &&
        /not found|site not found/i.test(f.bodySnippet ?? '')
      ) {
        return {
          status: 'failed',
          message:
            'DNS points to Netlify, but Netlify has no site for this domain (404 Site Not Found).',
          evidence,
          fix: makeFix(obs, `Netlify returns 404 for ${obs.domain}.`, [
            'In Netlify, open the site > Domain management and add the custom domain (apex and www).',
            'Confirm there is a published deploy and that the domain is not claimed by another site.',
          ]),
        };
      }
    }

    // 2. Only half of the setup is on the provider.
    const apexOnly = found.filter((f) => f.apex && !f.www);
    const wwwOnly = found.filter((f) => f.www && !f.apex);
    if (found.length > 1) {
      return {
        status: 'warning',
        message: `Apex and www point to different hosting providers (${names}). Visitors may see different sites.`,
        evidence,
        fix: makeFix(obs, `Mixed hosting providers: ${names}.`, [
          'Decide which provider hosts the site.',
          'Point both the apex and www records to that provider and remove records pointing to the other one.',
        ]),
      };
    }
    const only = found[0]!;
    const rec = only.provider.recommended;
    if (apexOnly.length || wwwOnly.length) {
      const missing = apexOnly.length ? 'www' : 'apex';
      return {
        status: 'warning',
        message: `${only.provider.name} is configured for the ${apexOnly.length ? 'apex' : 'www'} only; the ${missing} does not point to it.`,
        evidence,
        fix: makeFix(
          obs,
          `${only.provider.name} setup covers only the ${apexOnly.length ? 'apex' : 'www'}.`,
          [
            apexOnly.length
              ? `Add a CNAME for "www" pointing to ${rec.wwwCname}.`
              : `Add an A record for the apex (@) pointing to ${rec.apexA}.`,
            `Add the ${missing} hostname to your ${only.provider.name} project's domains so it gets a certificate.`,
          ],
        ),
      };
    }

    // 3. Stale IPv6 records.
    if (!only.provider.supportsIpv6 && obs.dns.apex.AAAA.answers.length > 0) {
      return {
        status: 'warning',
        message: `The apex has AAAA (IPv6) records but ${only.provider.name} uses IPv4 for custom domains. IPv6 visitors may be sent to the wrong server.`,
        evidence: { ...evidence, aaaa: obs.dns.apex.AAAA.answers },
        fix: makeFix(obs, `Leftover AAAA records next to a ${only.provider.name} A record.`, [
          "Delete the AAAA records for the apex (and www) unless they are your provider's own.",
        ]),
      };
    }
    return { status: 'passed', message: `${only.provider.name} setup looks correct.`, evidence };
  },
};
