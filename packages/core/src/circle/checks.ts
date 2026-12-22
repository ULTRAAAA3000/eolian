/** Publish checks for the closed part: the ways a closed page ends up public by accident. */
import { resolveRef, type Finding } from '../checks';
import type { FileEntry } from '../types';
import { areaFor, type CircleArea } from './config';

const PRIVATE_KINDS = /\.(pdf|png|jpe?g|gif|webp|avif|mp4|webm|mov|mp3|m4a|ogg|docx?|xlsx?|csv)$/i;

export async function circleFindings(input: {
  areas: CircleArea[];
  draft: FileEntry[];
  live: FileEntry[];
  /** Addresses built from collections. */
  builtPaths: string[];
  read(entry: FileEntry): Promise<Uint8Array>;
  /** The owner's own publish only warns; an agent is stopped. */
  owner: boolean;
}): Promise<Finding[]> {
  const { areas, draft, live, builtPaths } = input;
  if (!areas.length) return [];
  const out: Finding[] = [];
  const all = [...draft.map((e) => e.path), ...builtPaths];

  for (const a of areas) {
    if (!all.some((p) => areaFor(areas, p)?.path === a.path))
      out.push({
        code: 'C-023',
        level: 'warn',
        message: `The closed place /${a.path} has no page or file yet.`,
        fix: 'Check the spelling, or put the closed pages into that folder.',
      });
  }

  // Pictures and documents that only closed pages use, but anyone with the address can open.
  const files = new Set(draft.map((e) => e.path));
  const usedPublicly = new Set<string>();
  const usedByClosed = new Map<string, string>();
  for (const e of draft) {
    if (!/\.(html?|css)$/i.test(e.path)) continue;
    const text = new TextDecoder().decode(await input.read(e));
    const closed = !!areaFor(areas, e.path);
    for (const m of text.matchAll(
      /(?:\b(?:href|src|poster)\s*=\s*|url\(\s*)(?:"([^"]*)"|'([^']*)'|([^\s"'>)]+))/gi,
    )) {
      const t = resolveRef(e.path, m[1] ?? m[2] ?? m[3] ?? '');
      if (!t || !files.has(t)) continue;
      if (closed) usedByClosed.set(t, e.path);
      else usedPublicly.add(t);
    }
  }
  let loose = 0;
  for (const [target, page] of usedByClosed) {
    if (areaFor(areas, target) || usedPublicly.has(target) || !PRIVATE_KINDS.test(target)) continue;
    if (++loose > 5) break;
    out.push({
      code: 'C-024',
      level: 'warn',
      path: page,
      message: `${target} is used by a closed page but is not closed itself: anyone with its address can open it.`,
      fix: 'Move the file into the closed folder and update the link.',
    });
  }

  // Closed content that now sits at an open address (a page moved or copied out).
  const secret = new Map<string, string>();
  for (const e of live) if (areaFor(areas, e.path) && e.size > 200) secret.set(e.hash, e.path);
  const already = new Set(live.filter((e) => !areaFor(areas, e.path)).map((e) => e.hash));
  let moved = 0;
  for (const e of draft) {
    const from = secret.get(e.hash);
    if (!from || areaFor(areas, e.path) || already.has(e.hash)) continue;
    if (++moved > 5) break;
    out.push({
      code: 'C-025',
      level: input.owner ? 'warn' : 'block',
      path: e.path,
      message: `This has the same content as the closed ${from}, at an address anyone can open.`,
      fix: 'Keep it in the closed folder, or ask the owner to open that place first.',
    });
  }
  return out;
}
