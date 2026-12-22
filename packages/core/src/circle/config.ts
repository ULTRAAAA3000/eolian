/**
 * Circle: the closed part of a site. This file is the one place that decides who may see what.
 *
 * An "area" is a path of the site. `lessons` closes the page lessons.html, everything in the
 * folder lessons/ (pages, pictures, documents) and the pages a collection builds there.
 * The most specific area wins. An area with no groups is open to every member.
 */
import { CoreError } from '../errors';
import { validatePath } from '../paths';

export interface CircleGroup {
  id: string;
  name: string;
}

export interface CircleArea {
  path: string;
  /** Group ids; empty means every member. */
  groups: string[];
}

export interface CircleConfig {
  groups: CircleGroup[];
  areas: CircleArea[];
  /** Visitors may ask the owner for access from the sign-in page. */
  requests: boolean;
  /** Shown on the sign-in page, e.g. how to join. Plain text written by the owner. */
  note: string;
}

export const CIRCLE_LIMITS = {
  groups: 20,
  areas: 50,
  members: 500,
  groupName: 40,
  note: 300,
  /** Requests waiting for the owner, per site. */
  requests: 50,
  /** Private files of one person, and of a whole site. */
  filesPerMember: 20,
  fileBytes: 5 * 1024 * 1024,
  siteFileBytes: 100 * 1024 * 1024,
} as const;

export const EMPTY_CIRCLE: CircleConfig = { groups: [], areas: [], requests: false, note: '' };

/** Whoever is asking. `member` carries the groups of an access that is still valid. */
export type Viewer =
  { kind: 'public' } | { kind: 'owner' } | { kind: 'member'; groups: ReadonlySet<string> };

export const PUBLIC_VIEWER: Viewer = { kind: 'public' };
export const OWNER_VIEWER: Viewer = { kind: 'owner' };

/** Paths that can never be closed: the public face of the site and the files search engines read. */
const NEVER = new Set([
  '',
  'index',
  '404',
  'site.json',
  'robots.txt',
  'sitemap.xml',
  'llms.txt',
  '_circle',
  '_templates',
]);

const fold = (s: string) => s.normalize('NFC').toLowerCase();

/** "/Lessons/", "lessons.html" and "lessons/index.html" all mean the area "lessons". */
export function areaPath(input: unknown): string {
  let p = typeof input === 'string' ? input.trim() : '';
  try {
    p = decodeURIComponent(p);
  } catch {
    throw new CoreError('invalid', `"${p}" is not a page or folder of the site.`);
  }
  p = p.replace(/^\/+|\/+$/g, '').replace(/\.html?$/i, '');
  p = p.replace(/\/index$/i, '');
  if (NEVER.has(fold(p)) || fold(p).startsWith('_circle/') || fold(p).startsWith('_templates/'))
    throw new CoreError(
      'invalid',
      `"${String(input)}" cannot be closed. The home page stays open; put closed pages in a folder such as "members".`,
    );
  if (validatePath(p))
    throw new CoreError('invalid', `"${p}" is not a page or folder of the site.`);
  return p.normalize('NFC');
}

export function areaMatches(area: string, file: string): boolean {
  const a = fold(area);
  const f = fold(file);
  return (
    f === a || f === `${a}.html` || f === `${a}.htm` || f === `${a}.md` || f.startsWith(`${a}/`)
  );
}

/** The area that rules a file, or null when the file is public. */
export function areaFor(areas: readonly CircleArea[], file: string): CircleArea | null {
  let best: CircleArea | null = null;
  for (const a of areas)
    if (areaMatches(a.path, file) && (!best || a.path.length > best.path.length)) best = a;
  return best;
}

export function allowed(areas: readonly CircleArea[], file: string, viewer: Viewer): boolean {
  const area = areaFor(areas, file);
  if (!area || viewer.kind === 'owner') return true;
  if (viewer.kind !== 'member') return false;
  return area.groups.length === 0 || area.groups.some((g) => viewer.groups.has(g));
}

// ---- settings -------------------------------------------------------------------------------

function newId(): string {
  const b = new Uint8Array(6);
  crypto.getRandomValues(b);
  return `g${Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')}`;
}

const oneLine = (v: unknown, max: number) =>
  (typeof v === 'string' ? v : '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f\s]+/g, ' ')
    .trim()
    .slice(0, max);

/**
 * Settings from the owner's form or an agent. Groups are told by name; ids are kept for names
 * that exist already, so members stay where they are. Areas name groups by id or by name.
 */
export function validateCircleConfig(input: unknown, current: CircleConfig): CircleConfig {
  const v = (input ?? {}) as Partial<Record<keyof CircleConfig, unknown>>;
  const list = (x: unknown) => (Array.isArray(x) ? x : []);

  let groups = current.groups;
  if (v.groups !== undefined) {
    const next: CircleGroup[] = [];
    for (const g of list(v.groups)) {
      const given = typeof g === 'string' ? { name: g } : ((g ?? {}) as Partial<CircleGroup>);
      const name = oneLine(given.name, CIRCLE_LIMITS.groupName);
      if (!name) continue;
      if (next.some((n) => fold(n.name) === fold(name)))
        throw new CoreError('invalid', `There are two groups named "${name}".`);
      // An id is only ever one the site already has: a new name never takes over old members.
      const known =
        current.groups.find((c) => c.id === given.id) ??
        current.groups.find((c) => fold(c.name) === fold(name));
      const id = known && !next.some((n) => n.id === known.id) ? known.id : newId();
      next.push({ id, name });
    }
    if (next.length > CIRCLE_LIMITS.groups)
      throw new CoreError('limit', `At most ${CIRCLE_LIMITS.groups} groups.`);
    groups = next;
  }

  const idOf = (ref: unknown): string => {
    const g =
      groups.find((x) => x.id === ref) ??
      groups.find((x) => typeof ref === 'string' && fold(x.name) === fold(ref.trim()));
    if (!g) throw new CoreError('invalid', `There is no group "${String(ref)}".`);
    return g.id;
  };

  let areas: CircleArea[];
  if (v.areas !== undefined) {
    areas = [];
    for (const a of list(v.areas)) {
      const given = (a ?? {}) as { path?: unknown; groups?: unknown };
      const path = areaPath(given.path);
      if (areas.some((x) => fold(x.path) === fold(path)))
        throw new CoreError('invalid', `"${path}" is listed twice.`);
      areas.push({ path, groups: [...new Set(list(given.groups).map(idOf))] });
    }
  } else {
    // A removed group leaves the areas it was in; an area that had only removed groups stays
    // closed to everyone but the owner until it is given another one.
    areas = current.areas.map((a) => {
      const left = a.groups.filter((g) => groups.some((x) => x.id === g));
      return { path: a.path, groups: a.groups.length && !left.length ? a.groups : left };
    });
  }
  if (areas.length > CIRCLE_LIMITS.areas)
    throw new CoreError('limit', `At most ${CIRCLE_LIMITS.areas} closed places.`);

  return {
    groups,
    areas,
    requests: v.requests === undefined ? current.requests : v.requests === true,
    note: v.note === undefined ? current.note : oneLine(v.note, CIRCLE_LIMITS.note),
  };
}

/** Whether `next` lets somebody in who `prev` kept out (null: the file was public). */
function opens(prev: CircleArea | null, next: CircleArea | null): boolean {
  if (!prev) return false;
  if (!next) return true;
  if (!prev.groups.length) return false;
  if (!next.groups.length) return true;
  return next.groups.some((g) => !prev.groups.includes(g));
}

/**
 * The part of a change that may take effect without the owner: it only closes more. An agent's
 * new closed page must never wait, public, for somebody to press a button.
 */
export function tighteningOf(current: CircleConfig, wanted: CircleConfig): CircleConfig {
  const groups = [...current.groups];
  for (const g of wanted.groups)
    if (!groups.some((x) => x.id === g.id || fold(x.name) === fold(g.name))) groups.push(g);
  const areas = current.areas.map((a) => ({ ...a }));
  for (const want of wanted.areas) {
    const prev = areaFor(current.areas, want.path);
    let next: CircleArea = { path: want.path, groups: want.groups };
    if (opens(prev, next)) {
      const both = prev!.groups.length
        ? next.groups.filter((g) => prev!.groups.includes(g))
        : next.groups;
      next = { path: want.path, groups: both.length ? both : prev!.groups };
    }
    const at = areas.findIndex((a) => fold(a.path) === fold(want.path));
    if (at === -1) areas.push(next);
    else areas[at] = next;
  }
  return { ...current, groups: groups.slice(0, CIRCLE_LIMITS.groups), areas };
}

/** The same rules, however the lists are ordered. */
export function sameCircle(a: CircleConfig, b: CircleConfig): boolean {
  const key = (c: CircleConfig) =>
    JSON.stringify([
      c.groups.map((g) => `${g.id}:${g.name}`).sort(),
      c.areas.map((x) => `${fold(x.path)}:${[...x.groups].sort().join(',')}`).sort(),
      c.requests,
      c.note,
    ]);
  return key(a) === key(b);
}

/** Settings in words, for agents and the owner's approval. */
export function describeCircle(c: CircleConfig): string {
  const name = (id: string) => c.groups.find((g) => g.id === id)?.name ?? 'a removed group';
  const areas = c.areas.map(
    (a) => `- /${a.path}: ${a.groups.length ? a.groups.map(name).join(', ') : 'every member'}`,
  );
  return [
    `Groups: ${c.groups.map((g) => g.name).join(', ') || 'none'}`,
    areas.length ? `Closed places:\n${areas.join('\n')}` : 'Closed places: none',
    `Visitors can ask for access: ${c.requests ? 'yes' : 'no'}`,
    ...(c.note ? [`Note on the sign-in page: ${c.note}`] : []),
  ].join('\n');
}
