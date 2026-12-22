/** TXT values at a name; an empty list means the record does not exist. Throws when unknown. */
export type LookupTxt = (name: string) => Promise<string[]>;

/** DNS over HTTPS (Cloudflare's resolver): Workers have no system resolver. */
export function dohTxt(fetchImpl: typeof fetch = (input, init) => fetch(input, init)): LookupTxt {
  return async (name) => {
    const res = await fetchImpl(
      `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(name)}&type=TXT`,
      { headers: { accept: 'application/dns-json' }, signal: AbortSignal.timeout(5000) },
    );
    if (!res.ok) throw new Error(`DNS lookup failed: ${res.status}`);
    const body = (await res.json()) as {
      Status: number;
      Answer?: { type: number; data: string }[];
    };
    // 0 = answered, 3 = the name does not exist. Anything else (SERVFAIL...) proves nothing.
    if (body.Status !== 0 && body.Status !== 3) throw new Error(`DNS status ${body.Status}`);
    return (body.Answer ?? [])
      .filter((a) => a.type === 16)
      .map((a) => {
        // Long TXT values come as several quoted strings.
        const parts = a.data.match(/"(?:[^"\\]|\\.)*"/g);
        return parts ? parts.map((p) => p.slice(1, -1)).join('') : a.data;
      });
  };
}
