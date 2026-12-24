import type { Rule } from '../types';
import { makeFix } from './helpers';

/**
 * Two headers any host can send and that cost nothing to add. Only a site with neither is
 * warned: one missing header is worth a mention, not a lower score.
 */
export const d016: Rule = {
  id: 'D-016',
  title: 'Security headers',
  weight: 3,
  evaluate(obs) {
    const page = [obs.http.apexHttps, obs.http.wwwHttps]
      .map((p) => p.final)
      .find((f) => f && f.status < 400 && f.url.startsWith('https:'));
    if (!page) {
      return {
        status: 'skipped',
        message: 'No page answered over HTTPS, so headers were not read.',
      };
    }
    const hsts = Boolean(page.headers['strict-transport-security']);
    const nosniff = /nosniff/i.test(page.headers['x-content-type-options'] ?? '');
    const evidence = { hsts, nosniff };
    if (hsts && nosniff) {
      return {
        status: 'passed',
        message: 'The home page sends Strict-Transport-Security and X-Content-Type-Options.',
        evidence,
      };
    }
    if (hsts || nosniff) {
      const missing = hsts ? 'X-Content-Type-Options' : 'Strict-Transport-Security';
      return {
        status: 'passed',
        message: `Basic protection is on. You could also send the ${missing} header.`,
        evidence,
      };
    }
    return {
      status: 'warning',
      message:
        'The home page sends neither Strict-Transport-Security nor X-Content-Type-Options, two basic protections for visitors.',
      evidence,
      fix: makeFix(obs, 'Basic security headers are missing.', [
        'In your host or CDN settings, add the response header "X-Content-Type-Options: nosniff".',
        'Once HTTPS works on every address of the site, add "Strict-Transport-Security: max-age=31536000". Browsers remember it, so do not add it while any part of the site still needs plain HTTP.',
      ]),
    };
  },
};
