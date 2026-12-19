import type { Observation, Rule } from '../types';
import { makeFix } from './helpers';

/** Nameserver markers. Data-driven: extend the lists, no code changes needed. */
const SUSPENDED_MARKERS = [
  // ICANN registrant email-verification suspension used by several registrars.
  {
    match: 'emailverification.info',
    reason: 'the registrar suspended the domain because the registrant email was never verified',
  },
];
const PARKING_MARKERS = [
  { match: 'sedoparking.com', reason: 'Sedo parking' },
  { match: 'parkingcrew.net', reason: 'ParkingCrew parking' },
  { match: 'bodis.com', reason: 'Bodis parking' },
  { match: 'above.com', reason: 'Above.com parking' },
];

const matchesMarker = (ns: string, marker: string) => ns === marker || ns.endsWith(`.${marker}`);

export function effectiveNameservers(obs: Observation): {
  registry: string[];
  live: string[];
  all: string[];
} {
  const registry = obs.rdap.nameservers;
  const live = obs.dns.apex.NS.answers;
  return { registry, live, all: [...new Set([...registry, ...live])] };
}

export const d002: Rule = {
  id: 'D-002',
  title: 'Nameservers',
  weight: 20,
  critical: true,
  evaluate(obs) {
    const { registry, live, all } = effectiveNameservers(obs);
    const evidence = { registry, live };

    const suspended = SUSPENDED_MARKERS.find((m) => all.some((ns) => matchesMarker(ns, m.match)));
    if (suspended) {
      return {
        status: 'failed',
        message: `Nameservers point to ${suspended.match}: ${suspended.reason}. The site and email are offline until this is resolved.`,
        evidence,
        fix: makeFix(
          obs,
          `The domain's nameservers are set to ${suspended.match} (${suspended.reason}).`,
          [
            'Open the email inbox of the domain registrant (the address given at registration) and look for a verification email from your registrar; also check spam.',
            'Click the verification link. If you cannot find the email, log in to the registrar, open the domain contacts and use "resend verification".',
            "After verification the registrar restores your original nameservers. If they do not return within a few hours, set them manually to your DNS provider's nameservers.",
          ],
        ),
      };
    }

    if (
      obs.rdap.state === 'ok' &&
      registry.length === 0 &&
      live.length === 0 &&
      obs.dns.apex.NS.ok
    ) {
      return {
        status: 'failed',
        message: 'The domain has no nameservers, so nothing can resolve.',
        evidence,
        fix: makeFix(obs, 'The domain has no nameserver delegation.', [
          "At your registrar, set the domain's nameservers to those given by your DNS or hosting provider (for example Cloudflare, Vercel or Netlify).",
          'Wait for propagation and re-run the check.',
        ]),
      };
    }

    const parked = PARKING_MARKERS.find((m) => all.some((ns) => matchesMarker(ns, m.match)));
    if (parked) {
      return {
        status: 'warning',
        message: `Nameservers point to a parking service (${parked.reason}), so your website is probably not being served from here.`,
        evidence,
        fix: makeFix(obs, `The nameservers are parking-service nameservers (${parked.reason}).`, [
          'If this domain should host your site, change its nameservers at the registrar to those of your DNS or hosting provider.',
        ]),
      };
    }

    if (all.length === 0) {
      return {
        status: 'skipped',
        message: 'Could not read nameservers from the registry or DNS.',
        evidence,
      };
    }

    if (registry.length > 0 && live.length > 0) {
      const a = new Set(registry);
      const same = live.every((ns) => a.has(ns)) && registry.every((ns) => live.includes(ns));
      if (!same) {
        return {
          status: 'warning',
          message:
            'The nameservers at the registry differ from the ones answering in DNS. This is normal for a short time after a change, but not for long.',
          evidence,
          fix: makeFix(obs, 'Registry nameservers and DNS-reported nameservers do not match.', [
            'At your registrar, confirm the nameservers are exactly the ones your DNS provider asked for.',
            'In your DNS provider, confirm the NS records at the zone apex match the registrar delegation.',
            'If you changed them in the last 24-48 hours, wait for propagation and re-check.',
          ]),
        };
      }
    }

    if (all.length < 2) {
      return {
        status: 'warning',
        message: 'Only one nameserver is configured. If it goes down, your domain stops resolving.',
        evidence,
        fix: makeFix(obs, 'Only one nameserver is configured.', [
          'Add at least two nameservers (most DNS providers give you two or more).',
        ]),
      };
    }
    return {
      status: 'passed',
      message: `${all.length} nameservers are configured and consistent.`,
      evidence,
    };
  },
};
