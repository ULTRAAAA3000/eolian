import type { LookupTxt } from '../dns';
import { sameSite } from './address';
import { parsePage } from './html';
import type { Download } from './scan';

/**
 * Proof that the person moving a site controls it. Without it this would be a tool for copying
 * anybody's site to phish its visitors. Any one of three is enough, and it is checked again
 * before every copy.
 */

export type ProofMethod = 'dns' | 'file' | 'meta';

export const proofRecord = (host: string, token: string) => ({
  dns: { name: `_eolian-challenge.${host}`, value: `eolian-verify=${token}` },
  file: { path: '/.well-known/eolian-verify.txt', content: token },
  meta: `<meta name="eolian-verify" content="${token}">`,
});

const decoder = new TextDecoder();

/** The tag counts only inside <head>: comment boxes and user content live in the body. */
export function hasProofTag(html: string, token: string): boolean {
  let page: ReturnType<typeof parsePage>;
  try {
    page = parsePage(html);
  } catch {
    return false;
  }
  const root = page.childNodes.find((n) => n.nodeName === 'html');
  const head =
    root && 'childNodes' in root ? root.childNodes.find((n) => n.nodeName === 'head') : undefined;
  if (!head || !('childNodes' in head)) return false;
  return head.childNodes.some(
    (n) =>
      n.nodeName === 'meta' &&
      'attrs' in n &&
      n.attrs.some((a) => a.name === 'name' && a.value.trim() === 'eolian-verify') &&
      n.attrs.some((a) => a.name === 'content' && a.value.trim() === token),
  );
}

export async function checkProof(
  origin: URL,
  token: string,
  deps: { lookupTxt: LookupTxt; download: Download },
): Promise<ProofMethod | null> {
  const want = proofRecord(origin.hostname, token);
  try {
    if ((await deps.lookupTxt(want.dns.name)).includes(want.dns.value)) return 'dns';
  } catch {
    // DNS did not answer; the other two ways may still work.
  }
  // A redirect to another site proves nothing about this one.
  const fetched = async (path: string) => {
    try {
      const res = await deps.download(new URL(path, origin), 1024 * 1024);
      return res.status === 200 && sameSite(res.url, origin) ? decoder.decode(res.bytes) : null;
    } catch {
      return null;
    }
  };
  if ((await fetched(want.file.path))?.trim() === token) return 'file';
  const home = await fetched('/');
  if (home && hasProofTag(home, token)) return 'meta';
  return null;
}
