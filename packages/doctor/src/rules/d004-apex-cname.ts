import type { Rule } from '../types';
import { makeFix } from './helpers';

export const d004: Rule = {
  id: 'D-004',
  title: 'CNAME on the apex domain',
  weight: 10,
  evaluate(obs) {
    const { apex } = obs.dns;
    if (!apex.CNAME.ok)
      return {
        status: 'skipped',
        message: 'DNS lookup failed.',
        evidence: { error: apex.CNAME.error },
      };
    if (apex.CNAME.answers.length === 0) {
      return { status: 'passed', message: 'The apex domain does not use a CNAME record.' };
    }
    const coexisting = (['MX', 'TXT', 'NS', 'CAA'] as const).filter(
      (t) => apex[t].answers.length > 0,
    );
    return {
      status: 'failed',
      message: `${obs.domain} is a CNAME to ${apex.CNAME.answers[0]}. A CNAME at the zone apex is not allowed by the DNS standard and breaks${coexisting.length ? ` ${coexisting.join('/')} records (email, verification, certificates)` : ' email and other records'}.`,
      evidence: { cname: apex.CNAME.answers, coexisting },
      fix: makeFix(
        obs,
        `The apex ${obs.domain} has a CNAME record (${apex.CNAME.answers[0]}), which conflicts with required apex records.`,
        [
          'Delete the CNAME on the apex (@).',
          'Use an A record with the IP address from your host instead, or, if your DNS provider supports it, an ALIAS/ANAME or "CNAME flattening" record (Cloudflare does this automatically).',
          'Keep the CNAME only on subdomains such as www.',
        ],
      ),
    };
  },
};
