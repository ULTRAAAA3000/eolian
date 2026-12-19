import { isPublicIp } from '../ssrf';
import type { Rule } from '../types';
import { addresses, makeFix } from './helpers';

export const d003: Rule = {
  id: 'D-003',
  title: 'A / AAAA / CNAME records',
  weight: 10,
  evaluate(obs) {
    const { apex, www } = obs.dns;
    if (!apex.A.ok && !apex.AAAA.ok) {
      return {
        status: 'skipped',
        message: 'DNS lookups failed, so address records were not checked.',
        evidence: { error: apex.A.error },
      };
    }
    const apexAddrs = addresses(obs, 'apex');
    const wwwAddrs = addresses(obs, 'www');
    const evidence = { apex: apexAddrs, www: wwwAddrs, wwwCname: www.CNAME.answers };

    // Domain on hold or NS-suspended: resolution failure is explained elsewhere.
    if (apexAddrs.length === 0 && apex.CNAME.answers.length === 0) {
      return {
        status: 'failed',
        message: `${obs.domain} has no A, AAAA or CNAME record, so browsers cannot find your site.`,
        evidence,
        fix: makeFix(obs, 'The apex domain has no address records.', [
          "In your DNS provider, add an A record for the apex (@) pointing to your host's IPv4 address (your hosting dashboard shows it).",
          "Alternatively, use your DNS provider's CNAME flattening / ALIAS record for the apex.",
          'Add an AAAA record only if your host gives you an IPv6 address.',
        ]),
      };
    }

    const reserved = [...apexAddrs, ...wwwAddrs].filter((ip) => !isPublicIp(ip));
    if (reserved.length) {
      return {
        status: 'failed',
        message: `DNS points to private or reserved address(es): ${[...new Set(reserved)].join(', ')}. Visitors on the internet cannot reach these.`,
        evidence: { ...evidence, reserved },
        fix: makeFix(
          obs,
          `DNS records resolve to non-public addresses (${[...new Set(reserved)].join(', ')}).`,
          [
            'Replace these A/AAAA records with the public IP address or hostname given by your hosting provider.',
          ],
        ),
      };
    }

    // CNAME that does not lead anywhere.
    for (const [label, set] of [
      ['apex', apex],
      ['www', www],
    ] as const) {
      if (
        set.CNAME.answers.length > 0 &&
        set.A.ok &&
        set.A.rcode === 0 &&
        addresses(obs, label).length === 0
      ) {
        return {
          status: 'failed',
          message: `${label === 'apex' ? obs.domain : `www.${obs.domain}`} is a CNAME to ${set.CNAME.answers[0]}, which does not resolve to an address.`,
          evidence,
          fix: makeFix(obs, `The CNAME target ${set.CNAME.answers[0]} does not resolve.`, [
            'Check the CNAME target for typos and confirm the service it points to still exists.',
            'Replace the target with the one currently shown in your hosting dashboard.',
          ]),
        };
      }
    }

    if (wwwAddrs.length === 0 && www.CNAME.answers.length === 0) {
      return {
        status: 'warning',
        message: `www.${obs.domain} has no DNS record. Visitors who type "www." will get an error.`,
        evidence,
        fix: makeFix(obs, 'The www subdomain has no DNS record.', [
          `Add a CNAME record for "www" pointing to ${obs.domain} (or to the hostname your host provides).`,
          'Make the www and non-www versions redirect to a single canonical address.',
        ]),
      };
    }

    // AAAA without A is a classic hosting break: IPv4-only visitors get nothing.
    if (
      apex.AAAA.answers.length > 0 &&
      apex.A.answers.length === 0 &&
      apex.CNAME.answers.length === 0
    ) {
      return {
        status: 'warning',
        message:
          'The apex has an AAAA (IPv6) record but no A (IPv4) record. Visitors without IPv6 cannot reach the site.',
        evidence,
        fix: makeFix(obs, 'AAAA record present without an A record.', [
          "Add an A record for the apex with your host's IPv4 address.",
        ]),
      };
    }
    return {
      status: 'passed',
      message: 'Address records are present and point to public addresses.',
      evidence,
    };
  },
};
