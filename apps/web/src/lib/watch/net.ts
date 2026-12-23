/** The network side of Watch. Addresses come from customers' pages, so every one is vetted. */
import type { WatchNet } from '@eolian/core';
import { DnsClient, observeRdap, safeFetch } from '@eolian/doctor';

const AGENT = 'EolianWatch/1.0 (+https://eolian.app/docs)';

export function watchNet(doFetch: typeof fetch = (input, init) => fetch(input, init)): WatchNet {
  const deps = () => {
    const dns = new DnsClient({ fetch: doFetch });
    return {
      dns,
      fetch: doFetch,
      resolve: (host: string) => dns.resolveAddresses(host),
      // Only the status is wanted.
      limits: { maxBytes: 1024, timeoutMs: 8000 },
    };
  };
  return {
    async link(url) {
      const d = deps();
      const res = await safeFetch(url, { ...d, headers: { 'user-agent': AGENT } });
      if (res.final) {
        const { status } = res.final;
        if (status === 404 || status === 410) return 'gone';
        return status < 400 ? 'ok' : 'unknown';
      }
      if (res.error?.kind !== 'dns') return 'unknown';
      // A resolver that failed looks the same as a name that is gone: ask which it was.
      const host = new URL(res.hops.at(-1)?.location ?? url).hostname;
      const answer = await d.dns.query(host, 'A');
      return answer.ok && answer.rcode === 3 ? 'gone' : 'unknown';
    },
    async domainExpiry(hostname) {
      const d = deps();
      // A registry only knows the registered name, so shop.example.com is asked as example.com.
      const labels = hostname.split('.');
      for (let from = Math.max(0, labels.length - 3); from <= labels.length - 2; from++) {
        const found = await observeRdap(labels.slice(from).join('.'), d);
        const at = found.state === 'ok' && found.expiresAt ? Date.parse(found.expiresAt) : NaN;
        if (!Number.isNaN(at)) return at;
      }
      return null;
    },
  };
}
