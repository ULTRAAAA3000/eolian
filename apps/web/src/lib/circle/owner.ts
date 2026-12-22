/** What the owner's dashboard does with Circle. Every caller has checked the session and the site. */
import {
  areaFor,
  CIRCLE_LIMITS,
  CoreError,
  type CircleConfig,
  type CircleMember,
  type Core,
  type Site,
} from '@eolian/core';
import { pickLang, siteLang } from '../slot/lang';
import { circleEmail } from './emails';
import { WORDS } from './lang';
import { sendWithin, siteName, type CircleMail } from './mail';

export interface OwnerDeps {
  core: Core;
  mail: CircleMail | null;
  origin: string;
  /** The site's own address, ending in "/". */
  siteUrl: string;
  now?: () => number;
}

const DAY = 86_400_000;
const text = (form: FormData, key: string) => String(form.get(key) ?? '').trim();
const groupsOf = (form: FormData) => form.getAll('group').map(String);

/** The end of the chosen day, UTC; empty for no end. */
export function untilFrom(value: string): number | null {
  if (!value) return null;
  const ms = Date.parse(`${value}T23:59:59Z`);
  if (!Number.isFinite(ms)) throw new CoreError('invalid', 'That end date is not valid.');
  return ms;
}

export const dateInput = (ms: number | null) => (ms ? new Date(ms).toISOString().slice(0, 10) : '');

/** The settings form: group names one per line, numbered rows of closed places. */
export function configFromForm(form: FormData, current: CircleConfig): unknown {
  const names = text(form, 'groups')
    .split(/\r?\n|,/)
    .map((s) => s.trim())
    .filter(Boolean);
  // Known by name: a new name is a new, empty group and never takes over somebody else's people.
  const groups = names.map((name) => {
    const byName = current.groups.find((g) => g.name.toLowerCase() === name.toLowerCase());
    return byName ? { id: byName.id, name } : { name };
  });
  const areas = [];
  for (let i = 0; i < CIRCLE_LIMITS.areas; i++) {
    const path = text(form, `area-${i}-path`);
    if (!path) continue;
    const ids = form.getAll(`area-${i}-group`).map(String);
    areas.push({
      path,
      // A group renamed or removed in this very save is followed by its id.
      groups: ids.filter((id) => groups.some((g) => 'id' in g && g.id === id)),
      wanted: ids.length,
    });
  }
  for (const a of areas)
    if (a.wanted && !a.groups.length)
      throw new CoreError(
        'invalid',
        `/${a.path} was open only to groups you removed. Tick who may see it now.`,
      );
  return {
    groups,
    areas: areas.map(({ path, groups }) => ({ path, groups })),
    requests: form.has('requests'),
    note: text(form, 'note'),
  };
}

async function mail(
  d: OwnerDeps,
  site: Site,
  member: CircleMember,
  kind: 'invite' | { title: string; url: string },
): Promise<boolean> {
  if (!d.mail) return false;
  const lang = pickLang(await siteLang(d.core, site.id));
  const w = WORDS[lang];
  const name = siteName(site.name);
  const news = kind !== 'invite';
  // One press turns news off, from the mail itself.
  const unsubscribeUrl = news
    ? `${d.siteUrl}_circle/unsubscribe?k=${await d.core.circle.newsKey(site.id, member.id)}`
    : undefined;
  const r = await sendWithin(d.core, d.mail, site.id, {
    to: member.email,
    idempotencyKey: `circle-${news ? 'news' : 'invite'}-${member.id}-${(d.now ?? Date.now)()}`,
    unsubscribeUrl,
    ...circleEmail({
      lang,
      site: name,
      origin: d.origin,
      unsubscribeUrl,
      subject: news ? w.newsSubject(name) : w.inviteSubject(name),
      heading: news ? w.newsSubject(name) : w.members,
      lines: [news ? w.newsLine(name, kind.title) : w.inviteLine(name)],
      action: news ? w.open : w.signIn,
      url: news ? kind.url : `${d.siteUrl}_circle/signin`,
    }),
  });
  return r?.status === 'sent';
}

/** Adds a person; with `invite`, tells them by mail (a plain text of ours, not the owner's). */
export async function addPerson(
  d: OwnerDeps,
  site: Site,
  form: FormData,
): Promise<'added' | 'invited' | 'not-mailed'> {
  const member = await d.core.circle.addMember(site.id, {
    email: text(form, 'email'),
    name: text(form, 'name'),
    groups: groupsOf(form),
    until: untilFrom(text(form, 'until')),
  });
  if (!form.has('invite')) return 'added';
  // Invitations go to addresses nobody has proved, so they are few.
  const ok =
    (await d.core.takeQuota(`cinv:${site.accountId}`, 30, DAY)) &&
    (await mail(d, site, member, 'invite'));
  return ok ? 'invited' : 'not-mailed';
}

export async function answerRequest(
  d: OwnerDeps,
  site: Site,
  form: FormData,
): Promise<'let-in' | 'refused'> {
  const email = text(form, 'email');
  const request = (await d.core.circle.listRequests(site.id)).find((r) => r.email === email);
  if (!request) throw new CoreError('not_found', 'That request is gone.');
  if (form.get('answer') !== 'yes') {
    await d.core.circle.removeRequest(site.id, email);
    return 'refused';
  }
  const member = await d.core.circle.addMember(site.id, {
    email,
    name: request.name,
    groups: groupsOf(form),
  });
  if (await d.core.takeQuota(`cinv:${site.accountId}`, 30, DAY))
    await mail(d, site, member, 'invite');
  return 'let-in';
}

/** Pages of the published site that are closed, to tell members about. */
export async function closedPages(core: Core, siteId: string): Promise<string[]> {
  const areas = (await core.circle.get(siteId))?.config.areas ?? [];
  if (!areas.length) return [];
  return (await core.listFiles(siteId, 'live'))
    .map((f) => f.path)
    .filter((p) => /\.html?$/i.test(p) && !p.startsWith('_') && areaFor(areas, p))
    .sort();
}

const titleOf = (html: string, path: string) =>
  /<title[^>]*>([^<]{1,200})<\/title>/i.exec(html)?.[1]?.trim() || path;

/**
 * Tells the members who may see a page that it is there. Only people who have signed in once (so
 * the address is theirs) and have not turned these mails off.
 */
export async function announce(
  d: OwnerDeps,
  site: Site,
  page: string,
): Promise<{ of: number; started: Promise<number> }> {
  const circle = await d.core.circle.get(site.id);
  if (!circle || !(await closedPages(d.core, site.id)).includes(page))
    throw new CoreError('invalid', 'Pick a published closed page.');
  if (!d.mail) throw new CoreError('blocked', 'Email is not set up on this server.');
  const now = (d.now ?? Date.now)();
  const area = areaFor(circle.config.areas, page)!;
  const people = (await d.core.circle.listMembers(site.id)).filter(
    (m) =>
      m.news &&
      m.confirmedAt !== null &&
      (m.until === null || m.until > now) &&
      (!area.groups.length || area.groups.some((g) => m.groups.includes(g))),
  );
  // The same page is announced once a day at most.
  if (!(await d.core.takeQuota(`cann:${site.id}:${page}`, 1, DAY)))
    throw new CoreError('limit', 'This page was already announced today.');
  const html = new TextDecoder().decode(await d.core.readFile(site.id, page, 'live'));
  const title = titleOf(html, page).replace(/[<>]/g, ' ').slice(0, 120);
  const url = `${d.siteUrl}${page.replace(/\.html?$/i, '').replace(/(^|\/)index$/i, '$1')}`;
  const started = (async () => {
    let sent = 0;
    for (const m of people) if (await mail(d, site, m, { title, url })) sent++;
    return sent;
  })();
  return { of: people.length, started };
}

/** A short-lived link with which the owner sees closed pages on the site itself. */
export async function ownerLook(d: OwnerDeps, site: Site, to: string): Promise<string> {
  const token = await d.core.circle.createToken(site.id, 'owner', { data: { to } });
  return `${d.siteUrl}_circle/enter#${token}`;
}

/** Uninstalling ends every session; the closed places stay closed. */
export async function endEverywhere(core: Core, accountId: string): Promise<void> {
  for (const site of await core.listSitesForAccount(accountId))
    await core.circle.endAllSessions(site.id);
}
