import type { Rule } from '../types';
import { makeFix } from './helpers';

const LOOKUP_MECHANISMS = /^(include:|a(:|\/|$)|mx(:|\/|$)|ptr(:|$)|exists:|redirect=)/i;

/** Rough count of DNS-lookup mechanisms in a single SPF record (nested includes are not followed). */
export function spfLookupCount(spf: string): number {
  return spf
    .split(/\s+/)
    .slice(1)
    .map((t) => t.replace(/^[+\-~?]/, ''))
    .filter((t) => LOOKUP_MECHANISMS.test(t)).length;
}

export const d008: Rule = {
  id: 'D-008',
  title: 'Email DNS (MX, SPF, DKIM, DMARC)',
  weight: 6,
  evaluate(obs) {
    const { apex, dmarc, dkimSelectors, dkimProbed } = obs.dns;
    if (!apex.MX.ok)
      return {
        status: 'skipped',
        message: 'DNS lookup failed.',
        evidence: { error: apex.MX.error },
      };

    // Null MX ("0 .") normalises to an empty host and means "no mail".
    const mx = apex.MX.answers.filter((m) => (m.split(/\s+/)[1] ?? '') !== '');
    const spfs = apex.TXT.answers.filter((t) => /^v=spf1(\s|$)/i.test(t));
    const dmarcRec = dmarc.answers.find((t) => /^v=DMARC1/i.test(t));
    const evidence = { mx, spf: spfs, dmarc: dmarcRec, dkimSelectors };

    if (spfs.length > 1) {
      return {
        status: 'failed',
        message: `${spfs.length} SPF records exist. Receivers treat multiple SPF records as an error, so SPF fails and mail may land in spam.`,
        evidence,
        fix: makeFix(obs, 'Multiple SPF TXT records on the apex.', [
          'Merge them into a single TXT record that starts with v=spf1, combining every include: and ip4: mechanism, ending with one ~all or -all.',
          'Delete the extra SPF records.',
        ]),
      };
    }

    if (mx.length === 0) {
      if (spfs.length === 0) {
        return {
          status: 'passed',
          message:
            'This domain does not receive email (no MX records), so no email DNS is required.',
          evidence,
        };
      }
    }

    const problems: string[] = [];
    const steps: string[] = [];
    if (mx.length === 0 && spfs.length > 0) {
      problems.push('SPF is set but there is no MX record');
      steps.push(
        'If you want to receive email, add the MX records from your mail provider; otherwise it is fine to leave as is.',
      );
    }
    if (mx.length > 0 && spfs.length === 0) {
      problems.push('no SPF record');
      steps.push(
        'Add a TXT record on the apex such as `v=spf1 include:<your-mail-provider> ~all` (your mail provider documents the exact value).',
      );
    }
    if (spfs[0]) {
      const n = spfLookupCount(spfs[0]);
      if (n > 10) {
        problems.push(`SPF uses ${n} DNS lookups (limit is 10)`);
        steps.push(
          'Reduce SPF includes (remove unused services or flatten them) so total DNS lookups stay at 10 or fewer.',
        );
      }
    }
    if (mx.length > 0 && !dmarcRec) {
      problems.push('no DMARC record');
      steps.push(
        `Add a TXT record at _dmarc.${obs.domain} such as \`v=DMARC1; p=none; rua=mailto:dmarc@${obs.domain}\` and tighten the policy later.`,
      );
    }
    if (mx.length > 0 && dkimSelectors.length === 0) {
      problems.push(`no DKIM key found (checked ${dkimProbed.length} common selectors)`);
      steps.push(
        'Enable DKIM signing in your mail provider and publish the DNS record it gives you. If you already did, your selector is just not one we probe.',
      );
    }

    if (problems.length) {
      return {
        status: 'warning',
        message: `Email setup is incomplete: ${problems.join('; ')}. Messages from this domain may be marked as spam or rejected.`,
        evidence,
        fix: makeFix(obs, `Email authentication gaps: ${problems.join('; ')}.`, steps),
      };
    }
    return { status: 'passed', message: 'MX, SPF, DMARC and DKIM look configured.', evidence };
  },
};
