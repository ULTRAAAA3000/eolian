import { CoreError, type Download } from '@eolian/core';
import { assertSafeUrl, BlockedTargetError, DnsFailure, type Resolver } from '@eolian/doctor';
import { readCapped } from '../import/git';

/**
 * The only way Transplant reaches the old site: public addresses on ports 80 and 443, every
 * redirect checked again, a size cap and a time limit. Eolian's own hosts are refused, so a copy
 * cannot be turned on somebody else's site here.
 */

const MAX_REDIRECTS = 5;
const TIMEOUT_MS = 15_000;

export function dohResolver(fetchImpl: typeof fetch = (i, o) => fetch(i, o)): Resolver {
  const cache = new Map<string, Promise<string[]>>();
  const ask = async (host: string, type: 'A' | 'AAAA') => {
    const res = await fetchImpl(
      `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(host)}&type=${type}`,
      { headers: { accept: 'application/dns-json' }, signal: AbortSignal.timeout(5000) },
    );
    if (!res.ok) throw new Error(`DNS lookup failed: ${res.status}`);
    const body = (await res.json()) as { Answer?: { type: number; data: string }[] };
    return (body.Answer ?? []).filter((a) => a.type === 1 || a.type === 28).map((a) => a.data);
  };
  return (host) => {
    let found = cache.get(host);
    if (!found) {
      found = Promise.all([ask(host, 'A'), ask(host, 'AAAA')]).then((r) => r.flat());
      cache.set(host, found);
    }
    return found;
  };
}

export const isOwnHost = (hostname: string, own: string[]) => {
  const h = hostname.toLowerCase().replace(/\.$/, '');
  return ['eolian.app', 'eolian.fyi', ...own].some((d) => h === d || h.endsWith(`.${d}`));
};

export function guardedDownload(opts: {
  ownHosts: string[];
  fetchImpl?: typeof fetch;
  resolve?: Resolver;
  /** How the visit is signed, and what is said about Eolian's own addresses. */
  agent?: string;
  ownMessage?: string;
}): Download {
  const doFetch: typeof fetch = opts.fetchImpl ?? ((i, o) => fetch(i, o));
  const resolve = opts.resolve ?? dohResolver(doFetch);
  return async (start, maxBytes) => {
    let url = new URL(start);
    url.hash = '';
    const signal = AbortSignal.timeout(TIMEOUT_MS);
    try {
      for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
        if (isOwnHost(url.hostname, opts.ownHosts))
          throw new CoreError(
            'invalid',
            opts.ownMessage ?? 'Sites that are already on Eolian cannot be moved.',
          );
        await assertSafeUrl(url, resolve);
        const res = await doFetch(url.toString(), {
          redirect: 'manual',
          signal,
          headers: {
            'user-agent': `${opts.agent ?? 'EolianTransplant'}/1.0 (+https://eolian.app)`,
            accept: '*/*',
          },
        });
        const location = res.headers.get('location');
        if (res.status >= 300 && res.status < 400 && location) {
          await res.body?.cancel().catch(() => undefined);
          url = new URL(location, url);
          url.hash = '';
          continue;
        }
        return {
          url,
          status: res.status,
          contentType: res.headers.get('content-type') ?? '',
          bytes: await readCapped(res.body, maxBytes),
        };
      }
    } catch (e) {
      if (e instanceof CoreError) {
        if (e.code === 'limit') throw new CoreError('limit', 'it is too large');
        throw e;
      }
      if (e instanceof BlockedTargetError)
        throw new CoreError('invalid', 'That address is not a public website.');
      if (e instanceof DnsFailure) throw new CoreError('invalid', 'That address does not exist.');
      throw new CoreError('invalid', 'The site did not answer.');
    }
    throw new CoreError('invalid', 'The address forwards too many times.');
  };
}
