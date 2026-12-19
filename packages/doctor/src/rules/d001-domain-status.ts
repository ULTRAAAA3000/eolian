import type { Rule } from '../types';
import { makeFix } from './helpers';

/** EPP statuses that stop a domain from resolving or being renewed normally. */
const BLOCKING: Record<string, string> = {
  clientHold: 'the registrar has put the domain on hold (it does not resolve)',
  serverHold: 'the registry has put the domain on hold (it does not resolve)',
  pendingDelete: 'the domain is scheduled for deletion',
  redemptionPeriod: 'the domain has expired and is in the redemption period',
  inactive: 'the domain has no nameserver delegation',
};
const DAY = 86_400_000;
const EXPIRY_WARN_DAYS = 30;

export const d001: Rule = {
  id: 'D-001',
  title: 'Domain registration status',
  weight: 25,
  critical: true,
  evaluate(obs) {
    const r = obs.rdap;
    if (r.state === 'unavailable') {
      return {
        status: 'skipped',
        message:
          'Registry data (RDAP) is not available for this domain, so registration status was not checked.',
        evidence: { error: r.error },
      };
    }
    if (r.state === 'not_found') {
      return {
        status: 'failed',
        message:
          'The registry reports no registration for this domain. It is either not registered or has been deleted.',
        fix: makeFix(obs, 'The domain is not registered.', [
          `Check the spelling of ${obs.domain}.`,
          'If you own it, log in at your registrar and look for an expired or deleted domain; restore or re-register it as soon as possible.',
          'If you do not own it yet, register it at a registrar.',
        ]),
      };
    }

    const blocking = r.statuses.filter((s) => s in BLOCKING);
    const evidence = { statuses: r.statuses, expiresAt: r.expiresAt, registrar: r.registrar };
    if (blocking.length) {
      return {
        status: 'failed',
        message: `Domain status "${blocking.join(', ')}": ${BLOCKING[blocking[0]!]}.`,
        evidence,
        fix: makeFix(
          obs,
          `The domain has registry status ${blocking.join(', ')}, which takes the site offline.`,
          [
            `Log in to your registrar${r.registrar ? ` (${r.registrar})` : ''} and open the domain ${obs.domain}.`,
            'Look for notices: unpaid renewal, an unverified contact email (ICANN WHOIS verification), a billing problem or an abuse complaint.',
            'Resolve the notice (pay, verify the email, or contact support) and ask the registrar to remove the hold.',
            'Wait for propagation; the hold status disappears from the registry within minutes to hours.',
          ],
        ),
      };
    }

    if (r.expiresAt) {
      const days = Math.floor((Date.parse(r.expiresAt) - Date.parse(obs.observedAt)) / DAY);
      if (Number.isFinite(days)) {
        if (days < 0) {
          return {
            status: 'failed',
            message: `The domain expired ${-days} day(s) ago.`,
            evidence: { ...evidence, daysToExpiry: days },
            fix: makeFix(obs, `The domain registration expired on ${r.expiresAt}.`, [
              'Log in to your registrar and renew the domain immediately; late renewals usually carry a fee and the window to recover is limited.',
              'Turn on auto-renew once it is restored.',
            ]),
          };
        }
        if (days <= EXPIRY_WARN_DAYS) {
          return {
            status: 'warning',
            message: `The domain expires in ${days} day(s).`,
            evidence: { ...evidence, daysToExpiry: days },
            fix: makeFix(obs, `The domain registration expires on ${r.expiresAt}.`, [
              'Renew the domain at your registrar.',
              'Enable auto-renew and make sure the payment method and the registrant email are valid.',
            ]),
          };
        }
      }
    }
    return { status: 'passed', message: 'The domain is registered and active.', evidence };
  },
};
