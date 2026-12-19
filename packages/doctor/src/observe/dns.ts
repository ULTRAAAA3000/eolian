import type { DnsAnswerSet, DnsObservation, DnsRecords, RecordType } from '../types';

/** DNS-over-HTTPS JSON client (Cloudflare / Google style). Fixed endpoints, never user-controlled. */

export const DEFAULT_DOH_ENDPOINTS = [
  'https://cloudflare-dns.com/dns-query',
  'https://dns.google/resolve',
];

const TYPE_CODES: Record<RecordType, number> = {
  A: 1,
  NS: 2,
  CNAME: 5,
  MX: 15,
  TXT: 16,
  AAAA: 28,
  CAA: 257,
};
const RECORD_TYPES = Object.keys(TYPE_CODES) as RecordType[];

/** Commonly used DKIM selectors; a hit proves DKIM is set up, a miss is only a hint. */
export const COMMON_DKIM_SELECTORS = [
  'default',
  'google',
  'selector1',
  'selector2',
  'k1',
  'k2',
  'mail',
  'dkim',
  'resend',
  's1',
  's2',
  'mxvault',
];

interface DohAnswer {
  name: string;
  type: number;
  data: string;
}
interface DohResponse {
  Status: number;
  Answer?: DohAnswer[];
}

export interface DnsClientOptions {
  fetch: typeof fetch;
  endpoints?: string[];
  timeoutMs?: number;
}

const stripDot = (s: string) => s.replace(/\.$/, '').toLowerCase();

/** `"a" "b"` -> `ab` (TXT strings are chunks of one value). */
function parseTxt(data: string): string {
  const parts = [...data.matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((m) =>
    m[1]!.replace(/\\(.)/g, '$1'),
  );
  return parts.length ? parts.join('') : data;
}

/** Cloudflare returns CAA in RFC 3597 form: `\# 17 000569737375656c...`. Convert to `0 issue "ca.example"`. */
function parseCaa(data: string): string {
  const m = /^\\#\s+(\d+)\s+([0-9a-fA-F\s]+)$/.exec(data);
  if (!m) return data;
  const hex = m[2]!.replace(/\s+/g, '');
  const bytes = hex.match(/../g)?.map((h) => parseInt(h, 16)) ?? [];
  if (bytes.length < 2) return data;
  const flags = bytes[0]!;
  const tagLen = bytes[1]!;
  const dec = new TextDecoder();
  const tag = dec.decode(new Uint8Array(bytes.slice(2, 2 + tagLen)));
  const value = dec.decode(new Uint8Array(bytes.slice(2 + tagLen)));
  return `${flags} ${tag} "${value}"`;
}

function normalise(type: RecordType, data: string): string {
  switch (type) {
    case 'A':
    case 'AAAA':
      return data.toLowerCase();
    case 'CNAME':
    case 'NS':
      return stripDot(data);
    case 'MX': {
      const [prio, host] = data.split(/\s+/);
      return `${prio} ${stripDot(host ?? '')}`;
    }
    case 'TXT':
      return parseTxt(data);
    case 'CAA':
      return parseCaa(data);
  }
}

export class DnsClient {
  private readonly cache = new Map<string, Promise<DnsAnswerSet>>();
  private readonly endpoints: string[];
  private readonly timeoutMs: number;

  constructor(private readonly opts: DnsClientOptions) {
    this.endpoints = opts.endpoints ?? DEFAULT_DOH_ENDPOINTS;
    this.timeoutMs = opts.timeoutMs ?? 4000;
  }

  query(name: string, type: RecordType): Promise<DnsAnswerSet> {
    const key = `${name}|${type}`;
    let p = this.cache.get(key);
    if (!p) {
      p = this.queryUncached(name, type);
      this.cache.set(key, p);
    }
    return p;
  }

  private async queryUncached(name: string, type: RecordType): Promise<DnsAnswerSet> {
    let lastError = 'no endpoints';
    for (const endpoint of this.endpoints) {
      try {
        const url = `${endpoint}?name=${encodeURIComponent(name)}&type=${type}`;
        const doFetch = this.opts.fetch;
        const res = await doFetch(url, {
          headers: { accept: 'application/dns-json' },
          signal: AbortSignal.timeout(this.timeoutMs),
        });
        if (!res.ok) {
          lastError = `DoH HTTP ${res.status}`;
          continue;
        }
        const json = (await res.json()) as DohResponse;
        // SERVFAIL may be resolver-specific; try the next resolver before giving up.
        if (json.Status === 2 && endpoint !== this.endpoints[this.endpoints.length - 1]) {
          lastError = 'SERVFAIL';
          continue;
        }
        const code = TYPE_CODES[type];
        const answers = (json.Answer ?? [])
          .filter((a) => a.type === code)
          .map((a) => normalise(type, a.data));
        return { ok: true, rcode: json.Status, answers: [...new Set(answers)] };
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err);
      }
    }
    return { ok: false, rcode: -1, answers: [], error: lastError };
  }

  /** A + AAAA addresses of a host (CNAME chains are followed by the resolver). Used for SSRF vetting. */
  async resolveAddresses(host: string): Promise<string[]> {
    const [a, aaaa] = await Promise.all([this.query(host, 'A'), this.query(host, 'AAAA')]);
    return [...a.answers, ...aaaa.answers];
  }

  async records(name: string): Promise<DnsRecords> {
    const entries = await Promise.all(
      RECORD_TYPES.map(async (t) => [t, await this.query(name, t)] as const),
    );
    return Object.fromEntries(entries) as DnsRecords;
  }
}

export async function observeDns(
  domain: string,
  client: DnsClient,
  selectors = COMMON_DKIM_SELECTORS,
): Promise<DnsObservation> {
  const [apex, www, dmarc, dkim] = await Promise.all([
    client.records(domain),
    client.records(`www.${domain}`),
    client.query(`_dmarc.${domain}`, 'TXT'),
    Promise.all(
      selectors.map(
        async (s) => [s, await client.query(`${s}._domainkey.${domain}`, 'TXT')] as const,
      ),
    ),
  ]);
  const dkimSelectors = dkim
    .filter(([, r]) => r.answers.some((v) => /v=DKIM1|p=/i.test(v)))
    .map(([s]) => s);
  return { apex, www, dmarc, dkimSelectors, dkimProbed: [...selectors] };
}
