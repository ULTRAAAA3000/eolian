import type { HttpProbe, Rule } from '../types';
import { hostOf, makeFix } from './helpers';

const DAY = 86_400_000;

const label = (p: HttpProbe) => hostOf(p.start);

export const d007: Rule = {
  id: 'D-007',
  title: 'HTTPS / SSL certificate',
  weight: 15,
  critical: true,
  evaluate(obs) {
    const { apexHttps: a, wwwHttps: w, apexHttp: h } = obs.http;
    const evidence: Record<string, unknown> = {
      apexHttps: a.final?.status ?? a.error?.kind,
      wwwHttps: w.final?.status ?? w.error?.kind,
    };

    // Cloudflare returns 525/526 when its own origin handshake fails.
    const originTls = [a, w].find(
      (p) => p.final && (p.final.status === 525 || p.final.status === 526),
    );
    const tlsErr = [a, w].find((p) => p.error?.kind === 'tls') ?? originTls;
    if (tlsErr) {
      const origin = tlsErr === originTls;
      return {
        status: 'failed',
        message: origin
          ? `Cloudflare cannot establish a secure connection to your origin server (HTTP ${tlsErr.final!.status}).`
          : `The HTTPS certificate for ${label(tlsErr)} is invalid or missing: ${tlsErr.error!.message}`,
        evidence,
        fix: makeFix(
          obs,
          origin
            ? 'Cloudflare cannot negotiate TLS with the origin.'
            : `HTTPS certificate problem on ${label(tlsErr)}.`,
          origin
            ? [
                "Install a valid certificate on your origin (a free Cloudflare Origin CA certificate works) or use your host's managed certificate.",
                'Set Cloudflare SSL/TLS mode to "Full (strict)" only after the origin certificate is valid.',
              ]
            : [
                'In your hosting dashboard, make sure this exact hostname (apex and www separately) is added to the project so a certificate is issued.',
                "Verify DNS points to the host and CAA records (if any) allow the host's certificate authority.",
                'Wait a few minutes for automatic issuance; if it does not appear, remove and re-add the domain to trigger re-issuance.',
              ],
        ),
      };
    }

    // Certificate dates, when a provider supplied them.
    for (const [name, cert] of [
      ['apex', obs.tls.apex],
      ['www', obs.tls.www],
    ] as const) {
      if (!cert) continue;
      const days = Math.floor((Date.parse(cert.notAfter) - Date.parse(obs.observedAt)) / DAY);
      if (!Number.isFinite(days)) continue;
      evidence[`${name}CertDays`] = days;
      if (days < 0) {
        return {
          status: 'failed',
          message: `The certificate for ${name === 'apex' ? obs.domain : `www.${obs.domain}`} expired ${-days} day(s) ago.`,
          evidence,
          fix: makeFix(obs, 'The HTTPS certificate has expired.', [
            'Trigger renewal in your hosting dashboard (or run your ACME client, e.g. certbot renew).',
            'If automatic renewal keeps failing, check that DNS and CAA records still allow validation.',
          ]),
        };
      }
      if (days <= 14) {
        return {
          status: 'warning',
          message: `The certificate for ${name === 'apex' ? obs.domain : `www.${obs.domain}`} expires in ${days} day(s) and has not auto-renewed.`,
          evidence,
          fix: makeFix(obs, 'Certificate close to expiry.', [
            'Check why automatic renewal is not happening (DNS pointing elsewhere, CAA blocking, a stuck ACME challenge) and renew manually.',
          ]),
        };
      }
    }

    if (!a.final && !w.final) {
      const kinds = [a.error?.kind, w.error?.kind].filter(Boolean);
      if (h.final) {
        return {
          status: 'failed',
          message:
            'The site answers on HTTP but not on HTTPS. Browsers will show a "Not secure" warning or refuse to connect.',
          evidence,
          fix: makeFix(obs, 'HTTPS is not available although HTTP works.', [
            'Enable HTTPS / managed certificates in your hosting dashboard for this domain.',
            'After the certificate is active, redirect all HTTP traffic to HTTPS.',
          ]),
        };
      }
      return {
        status: 'skipped',
        message: `The site could not be reached over HTTPS or HTTP (${kinds.join(', ') || 'no response'}), so SSL was not evaluated.`,
        evidence,
      };
    }

    // HTTP should upgrade to HTTPS.
    if (h.final) {
      const upgraded = hostOf(h.final.url) !== '' && new URL(h.final.url).protocol === 'https:';
      if (!upgraded) {
        return {
          status: 'warning',
          message: 'HTTPS works, but plain HTTP is served without redirecting to HTTPS.',
          evidence,
          fix: makeFix(obs, 'HTTP does not redirect to HTTPS.', [
            'Enable "force HTTPS" / "redirect HTTP to HTTPS" in your host or CDN settings.',
          ]),
        };
      }
    }
    return { status: 'passed', message: 'HTTPS works and HTTP redirects to HTTPS.', evidence };
  },
};
