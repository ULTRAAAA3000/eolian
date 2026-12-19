/**
 * SSRF protection primitives.
 *
 * The Doctor fetches attacker-chosen hostnames, so every outbound HTTP request goes
 * through `safeFetch`, which enforces:
 *  - http/https only, standard ports only (80/443);
 *  - the hostname must resolve (via DoH) exclusively to public IP addresses, on the
 *    first request and on every redirect hop;
 *  - manual redirect handling with a hop limit and loop detection;
 *  - a hard timeout and a response-size cap (body is streamed and cancelled).
 *
 * Limitation: the address we validate (DoH) is not pinned to the connection the
 * platform makes, so a DNS-rebinding race is theoretically possible. Cloudflare Workers
 * additionally cannot reach private ranges or Cloudflare-internal services via fetch,
 * which is the second layer of defence.
 */

export class BlockedTargetError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BlockedTargetError';
  }
}

// ---------------------------------------------------------------------------
// IP classification
// ---------------------------------------------------------------------------

export function parseIPv4(ip: string): number[] | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip);
  if (!m) return null;
  const parts = m.slice(1).map(Number);
  return parts.every((n) => n >= 0 && n <= 255) ? parts : null;
}

/** Expands an IPv6 literal into 8 16-bit groups, or null when invalid. */
export function parseIPv6(input: string): number[] | null {
  let ip = input.replace(/^\[|\]$/g, '');
  const zone = ip.indexOf('%');
  if (zone !== -1) ip = ip.slice(0, zone);
  if (!ip.includes(':')) return null;

  // Embedded IPv4 tail (::ffff:1.2.3.4)
  const lastColon = ip.lastIndexOf(':');
  const tail = ip.slice(lastColon + 1);
  if (tail.includes('.')) {
    const v4 = parseIPv4(tail);
    if (!v4) return null;
    const hi = ((v4[0]! << 8) | v4[1]!).toString(16);
    const lo = ((v4[2]! << 8) | v4[3]!).toString(16);
    ip = `${ip.slice(0, lastColon + 1)}${hi}:${lo}`;
  }

  const halves = ip.split('::');
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(':') : [];
  const rest = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  let groups: string[];
  if (halves.length === 2) {
    const missing = 8 - head.length - rest.length;
    if (missing < 1) return null;
    groups = [...head, ...Array<string>(missing).fill('0'), ...rest];
  } else {
    groups = head;
  }
  if (groups.length !== 8) return null;
  const out: number[] = [];
  for (const g of groups) {
    if (!/^[0-9a-f]{1,4}$/i.test(g)) return null;
    out.push(parseInt(g, 16));
  }
  return out;
}

export function isPublicIPv4(p: number[]): boolean {
  const [a, b, c] = p as [number, number, number, number];
  if (a === 0) return false; // "this" network
  if (a === 10) return false; // RFC1918
  if (a === 100 && b >= 64 && b <= 127) return false; // CGNAT
  if (a === 127) return false; // loopback
  if (a === 169 && b === 254) return false; // link-local, cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return false; // RFC1918
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return false; // IETF / TEST-NET-1
  if (a === 192 && b === 88 && c === 99) return false; // 6to4 relay
  if (a === 192 && b === 168) return false; // RFC1918
  if (a === 198 && (b === 18 || b === 19)) return false; // benchmarking
  if (a === 198 && b === 51 && c === 100) return false; // TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return false; // TEST-NET-3
  if (a >= 224) return false; // multicast, reserved, broadcast
  return true;
}

export function isPublicIPv6(g: number[]): boolean {
  const [g0, g1, g2, g3, g4, g5, g6, g7] = g as [
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  const allZeroTo = (n: number) => g.slice(0, n).every((x) => x === 0);
  if (allZeroTo(7) && (g7 === 0 || g7 === 1)) return false; // :: and ::1
  // IPv4-mapped (::ffff:a.b.c.d) and deprecated IPv4-compatible (::a.b.c.d)
  if (allZeroTo(5) && (g5 === 0xffff || g5 === 0)) {
    return isPublicIPv4([g6 >> 8, g6 & 255, g7 >> 8, g7 & 255]);
  }
  // NAT64 well-known prefix 64:ff9b::/96 embeds an IPv4 address
  if (g0 === 0x64 && g1 === 0xff9b && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) {
    return isPublicIPv4([g6 >> 8, g6 & 255, g7 >> 8, g7 & 255]);
  }
  if (g0 === 0x2002) return isPublicIPv4([g1 >> 8, g1 & 255, g2 >> 8, g2 & 255]); // 6to4
  if (g0 === 0x2001 && g1 === 0) return false; // Teredo
  if (g0 === 0x2001 && g1 === 0xdb8) return false; // documentation
  if ((g0 & 0xfe00) === 0xfc00) return false; // unique local fc00::/7
  if ((g0 & 0xffc0) === 0xfe80) return false; // link-local fe80::/10
  if ((g0 & 0xffc0) === 0xfec0) return false; // site-local (deprecated)
  if ((g0 & 0xff00) === 0xff00) return false; // multicast
  if (g0 === 0x0100 && g1 === 0 && g2 === 0 && g3 === 0) return false; // discard
  // Only global unicast 2000::/3 is routable on the public internet.
  return (g0 & 0xe000) === 0x2000;
}

/** True only for syntactically valid, publicly routable IPv4/IPv6 addresses. */
export function isPublicIp(ip: string): boolean {
  const v4 = parseIPv4(ip);
  if (v4) return isPublicIPv4(v4);
  const v6 = parseIPv6(ip);
  if (v6) return isPublicIPv6(v6);
  return false;
}

export function isIpLiteral(host: string): boolean {
  return parseIPv4(host) !== null || parseIPv6(host) !== null || /^[0-9.]+$/.test(host);
}

// ---------------------------------------------------------------------------
// Safe fetch
// ---------------------------------------------------------------------------

export type Resolver = (hostname: string) => Promise<string[]>;

export interface SafeFetchLimits {
  timeoutMs: number;
  maxBytes: number;
  maxRedirects: number;
}

export const DEFAULT_LIMITS: SafeFetchLimits = {
  timeoutMs: 8000,
  maxBytes: 256 * 1024,
  maxRedirects: 8,
};

export interface SafeHop {
  url: string;
  status: number;
  location?: string;
}

export interface SafeFetchResult {
  hops: SafeHop[];
  final?: { url: string; status: number; headers: Headers; body: string };
  error?: {
    kind:
      | 'dns'
      | 'tls'
      | 'timeout'
      | 'connect'
      | 'blocked'
      | 'too_many_redirects'
      | 'redirect_loop'
      | 'other';
    message: string;
  };
}

export interface SafeFetchDeps {
  fetch: typeof fetch;
  /** Resolves A+AAAA for a hostname; used to vet targets. */
  resolve: Resolver;
  limits?: Partial<SafeFetchLimits>;
  headers?: Record<string, string>;
}

/** Throws BlockedTargetError unless the URL is safe to request. */
export async function assertSafeUrl(url: URL, resolve: Resolver): Promise<void> {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new BlockedTargetError(`Scheme ${url.protocol} is not allowed.`);
  }
  if (url.username || url.password)
    throw new BlockedTargetError('Credentials in URL are not allowed.');
  const port = url.port || (url.protocol === 'https:' ? '443' : '80');
  if (port !== '80' && port !== '443') throw new BlockedTargetError(`Port ${port} is not allowed.`);

  const host = url.hostname
    .replace(/^\[|\]$/g, '')
    .replace(/\.$/, '')
    .toLowerCase();
  if (isIpLiteral(host)) {
    if (!isPublicIp(host)) throw new BlockedTargetError(`Address ${host} is not a public IP.`);
    return;
  }
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    throw new BlockedTargetError(`Host ${host} is not allowed.`);
  }
  const ips = await resolve(host);
  if (ips.length === 0) throw new DnsFailure(`${host} does not resolve.`);
  const bad = ips.find((ip) => !isPublicIp(ip));
  if (bad) throw new BlockedTargetError(`${host} resolves to a non-public address (${bad}).`);
}

/** The hostname does not resolve to any address. */
export class DnsFailure extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DnsFailure';
  }
}

async function readCapped(res: Response, maxBytes: number): Promise<string> {
  if (!res.body) return '';
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (total < maxBytes) {
      const { done, value } = await reader.read();
      if (done || !value) break;
      const room = maxBytes - total;
      chunks.push(value.length > room ? value.subarray(0, room) : value);
      total += Math.min(value.length, room);
    }
  } finally {
    // Stop downloading; ignore errors from already-closed streams.
    await reader.cancel().catch(() => undefined);
  }
  const buf = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    buf.set(c, off);
    off += c.length;
  }
  return new TextDecoder('utf-8', { fatal: false }).decode(buf);
}

const TLS_RE =
  /(ssl|tls|cert|handshake|self[- ]signed|unable to verify|hostname mismatch|525|526)/i;

export function classifyError(err: unknown): NonNullable<SafeFetchResult['error']> {
  if (err instanceof BlockedTargetError) return { kind: 'blocked', message: err.message };
  if (err instanceof DnsFailure) return { kind: 'dns', message: err.message };
  const message = err instanceof Error ? err.message : String(err);
  const name = err instanceof Error ? err.name : '';
  if (name === 'AbortError' || name === 'TimeoutError' || /timed? ?out|aborted/i.test(message)) {
    return { kind: 'timeout', message: 'The request timed out.' };
  }
  if (TLS_RE.test(message)) return { kind: 'tls', message };
  if (/connect|refused|reset|network|lost|unreachable/i.test(message))
    return { kind: 'connect', message };
  return { kind: 'other', message };
}

/**
 * Fetches a URL following redirects manually, vetting every hop. Never throws:
 * failures are returned in `error` together with the hops seen so far.
 */
export async function safeFetch(startUrl: string, deps: SafeFetchDeps): Promise<SafeFetchResult> {
  const limits = { ...DEFAULT_LIMITS, ...deps.limits };
  const hops: SafeHop[] = [];
  const seen = new Set<string>();
  const deadline = Date.now() + limits.timeoutMs;
  let current = startUrl;

  try {
    for (;;) {
      const url = new URL(current);
      url.hash = '';
      const key = url.toString();
      if (seen.has(key))
        return { hops, error: { kind: 'redirect_loop', message: 'Redirect loop detected.' } };
      seen.add(key);

      await assertSafeUrl(url, deps.resolve);

      const remaining = deadline - Date.now();
      if (remaining <= 0)
        return { hops, error: { kind: 'timeout', message: 'The request timed out.' } };

      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), remaining);
      let res: Response;
      try {
        const doFetch = deps.fetch;
        res = await doFetch(key, {
          method: 'GET',
          redirect: 'manual',
          signal: ctrl.signal,
          headers: {
            'user-agent': 'EolianSiteDoctor/1.0 (+https://eolian.app/doctor)',
            accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5',
            ...deps.headers,
          },
        });

        const status = res.status;
        const isRedirect = status >= 300 && status < 400 && res.headers.has('location');
        if (isRedirect) {
          let next: string;
          try {
            next = new URL(res.headers.get('location')!, key).toString();
          } catch {
            hops.push({ url: key, status });
            return { hops, error: { kind: 'other', message: 'Invalid redirect Location header.' } };
          }
          hops.push({ url: key, status, location: next });
          await res.body?.cancel().catch(() => undefined);
          if (hops.length > limits.maxRedirects) {
            return {
              hops,
              error: {
                kind: 'too_many_redirects',
                message: `More than ${limits.maxRedirects} redirects.`,
              },
            };
          }
          current = next;
          continue;
        }

        const body = await readCapped(res, limits.maxBytes);
        hops.push({ url: key, status });
        return { hops, final: { url: key, status, headers: res.headers, body } };
      } finally {
        clearTimeout(timer);
      }
    }
  } catch (err) {
    return { hops, error: classifyError(err) };
  }
}
