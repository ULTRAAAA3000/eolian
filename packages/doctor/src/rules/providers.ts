import type { Observation } from '../types';

/**
 * Data-driven hosting-provider signatures. Add a provider here (and, if needed,
 * a check in d010) without touching the engine.
 */
export interface ProviderSignature {
  id: 'vercel' | 'netlify';
  name: string;
  /** Exact IPv4 addresses or CIDR /24 prefixes (written as "a.b.c."). */
  ipv4: { exact: string[]; prefixes: string[] };
  cnameSuffix: RegExp;
  /** Header name -> regex on value. */
  headers: [string, RegExp][];
  /** Recommended records, for fix text. */
  recommended: { apexA: string; wwwCname: string };
  /** CA that the platform uses for automatic certificates (for CAA compatibility). */
  caa: string[];
  supportsIpv6: boolean;
}

export const PROVIDERS: ProviderSignature[] = [
  {
    id: 'vercel',
    name: 'Vercel',
    ipv4: { exact: ['76.76.21.21'], prefixes: ['216.198.79.', '64.29.17.'] },
    cnameSuffix: /(^|\.)vercel-dns(-\d+)?\.com$/,
    headers: [
      ['server', /^vercel$/i],
      ['x-vercel-id', /./],
    ],
    recommended: { apexA: '76.76.21.21', wwwCname: 'cname.vercel-dns.com' },
    caa: ['letsencrypt.org'],
    supportsIpv6: false,
  },
  {
    id: 'netlify',
    name: 'Netlify',
    ipv4: { exact: ['75.2.60.5'], prefixes: [] },
    cnameSuffix: /(^|\.)netlify\.(app|com)$/,
    headers: [
      ['server', /^netlify$/i],
      ['x-nf-request-id', /./],
    ],
    recommended: { apexA: '75.2.60.5', wwwCname: '<your-site>.netlify.app' },
    caa: ['letsencrypt.org'],
    supportsIpv6: false,
  },
];

export interface ProviderSignals {
  provider: ProviderSignature;
  /** Where the evidence came from. */
  via: ('apex-a' | 'www-a' | 'www-cname' | 'apex-header' | 'www-header')[];
  apex: boolean;
  www: boolean;
}

function ipMatches(sig: ProviderSignature, ip: string): boolean {
  return sig.ipv4.exact.includes(ip) || sig.ipv4.prefixes.some((p) => ip.startsWith(p));
}

function headerMatches(
  sig: ProviderSignature,
  headers: Record<string, string> | undefined,
): boolean {
  if (!headers) return false;
  return sig.headers.some(([name, re]) => headers[name] !== undefined && re.test(headers[name]!));
}

export function detectProviders(obs: Observation): ProviderSignals[] {
  const out: ProviderSignals[] = [];
  for (const sig of PROVIDERS) {
    const via: ProviderSignals['via'] = [];
    let apex = false;
    let www = false;
    const apexHeaders = obs.http.apexHttps.final?.headers ?? obs.http.apexHttp.final?.headers;
    const wwwHeaders = obs.http.wwwHttps.final?.headers ?? obs.http.wwwHttp.final?.headers;
    const checks: [boolean, ProviderSignals['via'][number], 'apex' | 'www'][] = [
      [obs.dns.apex.A.answers.some((ip) => ipMatches(sig, ip)), 'apex-a', 'apex'],
      [obs.dns.apex.CNAME.answers.some((c) => sig.cnameSuffix.test(c)), 'apex-a', 'apex'],
      [obs.dns.www.A.answers.some((ip) => ipMatches(sig, ip)), 'www-a', 'www'],
      [obs.dns.www.CNAME.answers.some((c) => sig.cnameSuffix.test(c)), 'www-cname', 'www'],
      [headerMatches(sig, apexHeaders), 'apex-header', 'apex'],
      [headerMatches(sig, wwwHeaders), 'www-header', 'www'],
    ];
    for (const [hit, source, side] of checks) {
      if (!hit) continue;
      via.push(source);
      if (side === 'apex') apex = true;
      else www = true;
    }
    if (apex || www) out.push({ provider: sig, via: [...new Set(via)], apex, www });
  }
  return out;
}
