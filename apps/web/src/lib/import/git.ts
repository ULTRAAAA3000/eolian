import { CoreError, MAX_UPLOAD_BYTES } from '@eolian/core';

/**
 * Downloads a public repository as a zip. Only the two hosts below are contacted, on addresses
 * built here from the checked parts of the link, so a link cannot send the Worker elsewhere.
 */

export interface GitSource {
  host: 'github' | 'gitlab';
  /** "owner/repo", or a longer group path on GitLab. */
  repo: string;
  ref: string;
  /** Folder inside the repository ('' = all of it). */
  subdir: string;
}

const PART = /^[A-Za-z0-9_][A-Za-z0-9._-]*$/;
const HELP =
  'Paste a link to a public GitHub or GitLab repository, like https://github.com/name/site.';

export function parseGitUrl(input: string): GitSource {
  let url: URL;
  try {
    const raw = input.trim().replace(/^git@(github|gitlab)\.com:/, 'https://$1.com/');
    url = new URL(/^[a-z]+:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    throw new CoreError('invalid', HELP);
  }
  const hostname = url.hostname.toLowerCase().replace(/^www\./, '');
  const host = hostname === 'github.com' ? 'github' : hostname === 'gitlab.com' ? 'gitlab' : null;
  if (!host || (url.protocol !== 'https:' && url.protocol !== 'http:'))
    throw new CoreError('invalid', HELP);
  const parts = url.pathname.split('/').filter(Boolean);
  // ".../tree/<branch>/<folder>" on GitHub, ".../-/tree/<branch>/<folder>" on GitLab.
  const marker = host === 'github' ? (parts[2] === 'tree' ? 2 : -1) : parts.indexOf('-');
  const repoParts = marker >= 0 ? parts.slice(0, marker) : parts;
  const rest = marker >= 0 ? parts.slice(host === 'github' ? marker + 1 : marker + 2) : [];
  if (repoParts.length) repoParts.push(repoParts.pop()!.replace(/\.git$/, ''));
  const [ref = 'HEAD', ...sub] = rest;
  if (
    repoParts.length < 2 ||
    (host === 'github' && repoParts.length !== 2) ||
    ![...repoParts, ref, ...sub].every((p) => PART.test(p) || p === '.well-known')
  ) {
    throw new CoreError('invalid', HELP);
  }
  return { host, repo: repoParts.join('/'), ref, subdir: sub.join('/') };
}

export function archiveUrl(s: GitSource): string {
  const name = s.repo.slice(s.repo.lastIndexOf('/') + 1);
  return s.host === 'github'
    ? `https://codeload.github.com/${s.repo}/zip/${s.ref}`
    : `https://gitlab.com/${s.repo}/-/archive/${s.ref}/${name}-${s.ref}.zip`;
}

/** Reads a body into memory, giving up as soon as it passes `max` bytes. */
export async function readCapped(
  body: ReadableStream<Uint8Array> | null,
  max: number = MAX_UPLOAD_BYTES,
): Promise<Uint8Array> {
  if (!body) return new Uint8Array();
  const reader = body.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > max) {
      await reader.cancel().catch(() => undefined);
      throw new CoreError('limit', `The upload is over ${Math.floor(max / 1024 / 1024)} MB.`);
    }
    parts.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

export async function fetchRepository(
  source: GitSource,
  fetchImpl: typeof fetch = (...a) => fetch(...a),
): Promise<Uint8Array> {
  let res: Response;
  try {
    res = await fetchImpl(archiveUrl(source), {
      headers: { 'user-agent': 'eolian-import' },
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    throw new CoreError('invalid', 'Could not reach the repository. Try again in a moment.');
  }
  if (!res.ok || /text\/html/i.test(res.headers.get('content-type') ?? '')) {
    await res.body?.cancel();
    throw new CoreError(
      'not_found',
      'Could not download the repository. It must be public, and the branch must exist. For a private one, upload a zip instead.',
    );
  }
  return readCapped(res.body);
}
