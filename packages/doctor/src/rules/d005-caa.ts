import type { Rule } from '../types';
import { makeFix } from './helpers';
import { detectProviders } from './providers';

interface Caa {
  tag: string;
  value: string;
}
function parseCaaRecords(answers: string[]): Caa[] {
  return answers.flatMap((a) => {
    const m = /^\d+\s+(\w+)\s+"?([^"]*)"?$/.exec(a.trim());
    return m
      ? [{ tag: m[1]!.toLowerCase(), value: m[2]!.trim().split(';')[0]!.trim().toLowerCase() }]
      : [];
  });
}

export const d005: Rule = {
  id: 'D-005',
  title: 'CAA records and certificate issuance',
  weight: 8,
  evaluate(obs) {
    const caa = obs.dns.apex.CAA;
    if (!caa.ok)
      return { status: 'skipped', message: 'DNS lookup failed.', evidence: { error: caa.error } };
    const records = parseCaaRecords(caa.answers);
    if (records.length === 0) {
      return {
        status: 'passed',
        message: 'No CAA records, so any certificate authority may issue certificates.',
      };
    }
    const issue = records.filter((r) => r.tag === 'issue');
    const allowed = issue.map((r) => r.value).filter(Boolean);
    const evidence = { caa: caa.answers, allowed };

    if (issue.length > 0 && allowed.length === 0) {
      return {
        status: 'failed',
        message:
          'CAA forbids all certificate authorities from issuing certificates, so HTTPS certificates cannot be issued or renewed.',
        evidence,
        fix: makeFix(
          obs,
          'A CAA record with an empty issuer (issue ";") blocks every certificate authority.',
          [
            'In your DNS provider, delete the CAA record `0 issue ";"` on the apex.',
            'Add `0 issue "letsencrypt.org"` (or the CA your host uses) instead.',
          ],
        ),
      };
    }
    if (issue.length === 0)
      return {
        status: 'passed',
        message: 'CAA records do not restrict certificate issuance.',
        evidence,
      };

    const providers = detectProviders(obs);
    const needed = providers.flatMap((p) => p.provider.caa);
    const missing = needed.filter((ca) => !allowed.includes(ca));
    if (needed.length && missing.length) {
      const p = providers[0]!.provider;
      return {
        status: 'failed',
        message: `CAA only allows ${allowed.join(', ')}, but ${p.name} issues certificates through ${missing.join(', ')}. Certificate issuance and renewal will fail.`,
        evidence: { ...evidence, provider: p.id, missing },
        fix: makeFix(obs, `CAA records block ${missing.join(', ')}, the CA used by ${p.name}.`, [
          `Add a CAA record on the apex: \`0 issue "${missing[0]}"\`.`,
          'Keep your existing CAA entries if you use other services.',
          `Re-issue the certificate from the ${p.name} dashboard.`,
        ]),
      };
    }
    return { status: 'passed', message: `CAA allows: ${allowed.join(', ')}.`, evidence };
  },
};
