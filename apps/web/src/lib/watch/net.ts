/** The network side of Watch. Addresses come from customers' pages, so every one is vetted. */
import { isOwnHost, type WatchNet } from '@eolian/core';
import { BlockedTargetError, DnsClient, observeRdap, safeFetch } from '@eolian/doctor';

const AGENT = 'EolianWatch/1.0 (+https://eolian.app/docs)';

/** `ownHosts`: Eolian's own, which are not asked even when somebody else redirects there. */
export function watchNet(
  ownHosts: string[] = [],
  doFetch: typeof fetch = (input, init) => fetch(input, init),
): WatchNet {
  // One client for the whole run: a site often links to the same few hosts.
  const dns = new DnsClient({ fetch: doFetch });
  const base = {
    fetch: doFetch,
    resolve: (host: string) => {
      if (isOwnHost(host, ownHosts)) throw new BlockedTargetError(`${host} is Eolian's own.`);
      return dns.resolveAddresses(host);
    },
  };
  const get = (url: string) =>
    safeFetch(url, {
      ...base,
      // Only the status is wanted.
      limits: { maxBytes: 1024, timeoutMs: 8000, maxRedirects: 5 },
      headers: { 'user-agent': AGENT },
    });
  const homes = new Map<string, Promise<boolean>>();
  /** Some servers answer 404 to every robot. Believed only from one that shows us its home page. */
  const answersUs = (origin: string) => {
    let home = homes.get(origin);
    if (!home) {
      home = get(`${origin}/`).then((r) => !!r.final && r.final.status < 400);
      homes.set(origin, home);
    }
    return home;
  };
  return {
    async link(url) {
      const res = await get(url);
      if (res.final) {
        const { status } = res.final;
        if (status === 410) return 'gone';
        if (status === 404)
          return (await answersUs(new URL(res.final.url).origin)) ? 'gone' : 'unknown';
        return status < 400 ? 'ok' : 'unknown';
      }
      if (res.error?.kind !== 'dns') return 'unknown';
      // A resolver that failed looks the same as a name that is gone: ask which it was.
      const host = new URL(res.hops.at(-1)?.location ?? url).hostname.replace(/\.$/, '');
      const answer = await dns.query(host, 'A');
      return answer.ok && answer.rcode === 3 ? 'gone' : 'unknown';
    },
    async domainExpiry(hostname) {
      // A registry only knows the registered name, so shop.example.com is asked as example.com.
      const labels = hostname.split('.');
      for (let from = Math.max(0, labels.length - 3); from <= labels.length - 2; from++) {
        const found = await observeRdap(labels.slice(from).join('.'), base);
        const at = found.state === 'ok' && found.expiresAt ? Date.parse(found.expiresAt) : NaN;
        if (!Number.isNaN(at)) return at;
      }
      return null;
    },
  };
}
