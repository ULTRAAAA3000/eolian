/**
 * Sends what is new on the sites to the services their owners connected. It compares rows with
 * a ledger of what was sent, so every way a booking changes is covered by one place. Run by the
 * cron in apps/serve; busy times are also refreshed when a visitor looks for a free time.
 * Used by both Workers, hence no web-only imports.
 */
import {
  formatWhen,
  REFUSED,
  type ConnectorId,
  type Core,
  type PendingItem,
  type Site,
} from '@eolian/core';
import type { Vault } from '../extensions/vault';
import { GoogleError, googleApi, tokenRequest, type GoogleApi, type GoogleClient } from './google';
import { sendText, sha256Hex, TelegramError } from './telegram';

export interface SyncDeps {
  core: Core;
  vault: Vault;
  /** Where the dashboard lives, for links in messages. */
  dash: string;
  google?: GoogleClient;
  telegramToken?: string;
  fetch?: typeof fetch;
  now?: () => number;
}

const DAY = 86_400_000;
/** How stale the calendar's busy times may be: in the cron, and when a visitor is looking. */
const BUSY_EVERY_MS = 5 * 60_000;
const BUSY_WHEN_LOOKING_MS = 60_000;
/** Sends in one run, all accounts together and each. The rest goes with a later run. */
const PER_RUN = 100;
const PER_ACCOUNT = 30;
/** Accounts in one run: a Worker invocation has a limit on database queries. */
const ACCOUNTS_PER_RUN = 20;
/** A run stops taking accounts after this, and nobody else starts while it holds its turn. */
const RUN_FOR_MS = 45_000;
const HELD_FOR_MS = 120_000;
/** A visit this long ago was erased by the yearly tidying, not by anyone: its event stays. */
const KEPT_IN_CALENDAR_MS = 60 * DAY;

type ExtensionId = 'google-calendar' | 'google-sheets' | 'telegram';

async function connection(d: SyncDeps, accountId: string, id: ExtensionId) {
  const row = await d.core.getExtensionConnection(accountId, id);
  if (!row || row.meta.broken) return null;
  const secret = await d.vault.open(accountId, id, row.sealed);
  // Telegram is installed before a chat is linked; until then there is nothing to send to.
  return secret && secret !== 'builtin' ? { secret, row } : null;
}

/** The service said no for good (access withdrawn, bot blocked): stop, and say so on screen. */
async function markBroken(d: SyncDeps, accountId: string, id: ExtensionId) {
  const row = await d.core.getExtensionConnection(accountId, id);
  if (!row) return;
  await d.core.setExtensionConnection(accountId, id, {
    sealed: row.sealed,
    meta: { ...row.meta, broken: true },
  });
  if (id === 'google-calendar') await d.core.connectors.clearAccountBusy(accountId);
}

async function googleFor(d: SyncDeps, accountId: string, id: 'google-calendar' | 'google-sheets') {
  if (!d.google) return null;
  const c = await connection(d, accountId, id);
  if (!c) return null;
  try {
    const t = await tokenRequest(
      d.google,
      { grant_type: 'refresh_token', refresh_token: c.secret },
      d.fetch,
    );
    return t.access_token
      ? { api: googleApi(t.access_token, d.fetch), connectedAt: c.row.connectedAt }
      : null;
  } catch (e) {
    if (e instanceof GoogleError && e.code === 'invalid_grant') await markBroken(d, accountId, id);
    return null;
  }
}

const str = (v: unknown) => (typeof v === 'string' || typeof v === 'number' ? String(v) : '');

interface Told {
  kind: string;
  happened: string;
  when: string;
  what: string;
  name: string;
  email: string;
  phone: string;
  note: string;
}

function booking(item: PendingItem, zone: string): Told {
  const b = item.data;
  const happened =
    b.status === 'cancelled' ? 'Cancelled' : item.sentState ? 'Moved' : 'New booking';
  return {
    kind: 'Booking',
    happened,
    when: formatWhen(Number(b.start_at), zone),
    what: `${str(b.service_name)} with ${str(b.staff_name)}`,
    name: str(b.name),
    email: str(b.email),
    phone: str(b.phone),
    note: str(b.note),
  };
}

function quote(item: PendingItem): Told {
  const q = item.data;
  const happened = { accepted: 'Quote accepted', declined: 'Quote declined' }[str(q.status)];
  return {
    kind: 'Quote',
    happened: happened ?? 'New price request',
    when: '',
    what: `#${str(q.number)} ${str(q.job_name)} ${q.unit ? `${str(q.size)} ${str(q.unit)}` : ''}`.trim(),
    name: str(q.name),
    email: str(q.email),
    phone: str(q.phone),
    note: str(q.description),
  };
}

function message(item: PendingItem): Told {
  let fields: Record<string, unknown> = {};
  try {
    fields = JSON.parse(str(item.data.payload)) as Record<string, unknown>;
  } catch {
    // Kept as an empty message rather than sent raw.
  }
  const find = (re: RegExp) => str(Object.entries(fields).find(([k]) => re.test(k))?.[1]);
  return {
    kind: 'Message',
    happened: `Message from the "${str(item.data.form)}" form`,
    when: '',
    what: '',
    name: find(/^name$/i),
    email: find(/^e-?mail$/i),
    phone: find(/^(phone|tel)$/i),
    note: Object.entries(fields)
      .map(([k, v]) => `${k}: ${str(v)}`)
      .join('\n')
      .slice(0, 1500),
  };
}

const asText = (site: Site, t: Told) =>
  [
    `${t.happened} · ${site.name}`,
    [t.when, t.what].filter(Boolean).join(' · '),
    // A form message already lists its fields.
    t.kind === 'Message' ? '' : [t.name, t.email, t.phone].filter(Boolean).join(' · '),
    t.note,
  ]
    .filter(Boolean)
    .join('\n');

const SHEET_HEADER = [
  'Logged (UTC)',
  'What happened',
  'When',
  'What',
  'Name',
  'Email',
  'Phone',
  'Note',
];

async function zoneOf(core: Core, siteId: string): Promise<string> {
  return (await core.getSlot(siteId))?.config.timezone ?? 'UTC';
}

/** Reads the calendar's busy times into the site's closed times. */
async function refreshSiteBusy(
  d: SyncDeps,
  api: () => Promise<GoogleApi | null>,
  site: Site,
): Promise<void> {
  const now = (d.now ?? Date.now)();
  const slot = await d.core.getSlot(site.id);
  const { config } = await d.core.connectors.get(site.id, 'calendar');
  // Marked first: a calendar that fails is asked again later, not on every visit.
  await d.core.connectors.mark(site.id, 'calendar', 'synced_at', now);
  if (!slot?.enabled || !config.busy) {
    await d.core.connectors.clearBusy(site.id);
    return;
  }
  const google = await api();
  if (!google) return;
  const days = Math.min(slot.config.horizon + 1, 90);
  const busy = await google.busy(now, now + days * DAY);
  // The settings may have changed while Google was answering.
  const latest = (await d.core.connectors.get(site.id, 'calendar')).config;
  if (!latest.busy) return;
  // Somebody's calendar who no longer takes bookings closes nobody's time.
  const known = !latest.person || slot.config.staff.some((p) => p.id === latest.person);
  await d.core.connectors.replaceBusy(site.id, latest.person, known ? busy : []);
}

/** Before showing free times: read the calendar again if what is known is a minute old. */
export async function refreshBusy(d: SyncDeps, site: Site): Promise<void> {
  const accountId = site.accountId;
  if (!accountId) return;
  const now = (d.now ?? Date.now)();
  const { syncedAt, config } = await d.core.connectors.get(site.id, 'calendar');
  if (!config.busy || now - syncedAt < BUSY_WHEN_LOOKING_MS) return;
  const connected = (await d.core.listExtensionConnections(accountId)).some(
    (c) => c.extensionId === 'google-calendar' && !c.meta.broken,
  );
  if (!connected) return;
  await refreshSiteBusy(
    d,
    async () => (await googleFor(d, accountId, 'google-calendar'))?.api ?? null,
    site,
  );
}

/** Asked once, and only when there is something to do with it. */
function once<T>(make: () => Promise<T>): () => Promise<T> {
  let made: Promise<T> | undefined;
  return () => (made ??= make());
}

export async function runConnectors(d: SyncDeps): Promise<{ sent: number; failed: number }> {
  const { core } = d;
  const c = core.connectors;
  const total = { sent: 0, failed: 0 };
  const clock = d.now ?? Date.now;
  let left = PER_RUN;
  let share = PER_ACCOUNT;
  /** Services that refused the whole account in this run: nothing more is tried with them. */
  let halted = new Set<ConnectorId>();

  /** What a failure means: whether it is this item's fault, and whether to go on. */
  async function refused(site: Site, id: ConnectorId, e: unknown): Promise<number> {
    const status = e instanceof GoogleError || e instanceof TelegramError ? e.status : 0;
    if (e instanceof TelegramError && status === 403)
      await markBroken(d, site.accountId!, 'telegram');
    // Access, quota or a wrong key: not the item's fault, so it does not count.
    if ([401, 403, 429].includes(status) || (e instanceof TelegramError && status === 404)) {
      halted.add(id);
      return 0;
    }
    // The calendar or spreadsheet is gone: the next run makes a new one.
    if (e instanceof GoogleError && status === 404) {
      halted.add(id);
      await c.mark(site.id, id, 'external_id', '');
      if (id === 'calendar') await c.reset(site.id, id);
      return 0;
    }
    return status === 400 ? REFUSED : 1;
  }

  /** One item: send, then note it. A crash between the two sends it twice, never loses it. */
  async function deliver(
    site: Site,
    id: ConnectorId,
    item: PendingItem,
    send: () => Promise<unknown>,
  ) {
    if (left <= 0 || share <= 0 || halted.has(id)) return;
    left--;
    share--;
    try {
      await send();
      await c.sent(site.id, id, item.ref, item.state);
      total.sent++;
    } catch (e) {
      total.failed++;
      const weight = await refused(site, id, e);
      if (weight) await c.failed(site.id, id, item.ref, item.state, weight);
    }
  }

  const turn = await c.claim('sync', HELD_FOR_MS);
  if (!turn) return total;
  const started = clock();
  try {
    const all = await c.accounts(['google-calendar', 'google-sheets', 'telegram']);
    // Carries on after the last account served, so that a busy one cannot keep others waiting.
    const queue = [
      ...all.filter((a) => a > turn.cursor),
      ...all.filter((a) => a <= turn.cursor),
    ].slice(0, ACCOUNTS_PER_RUN);
    for (const accountId of queue) {
      if (left <= 0 || clock() - started > RUN_FOR_MS) break;
      await c.advance('sync', accountId);
      try {
        await account(accountId);
      } catch (e) {
        total.failed++;
        console.error('connectors', accountId, e instanceof Error ? e.message : e);
      }
    }
  } finally {
    await c.release('sync');
  }
  return total;

  async function account(accountId: string) {
    share = PER_ACCOUNT;
    halted = new Set();
    const have = new Map(
      (await core.listExtensionConnections(accountId))
        .filter((x) => !x.meta.broken)
        .map((x) => [x.extensionId, x.connectedAt]),
    );
    const chatAt = d.telegramToken ? have.get('telegram') : undefined;
    const calendarAt = d.google ? have.get('google-calendar') : undefined;
    const sheetsAt = d.google ? have.get('google-sheets') : undefined;
    if (chatAt === undefined && calendarAt === undefined && sheetsAt === undefined) return;
    const chat = once(async () => (await connection(d, accountId, 'telegram'))?.secret ?? null);
    const calendar = once(
      async () => (await googleFor(d, accountId, 'google-calendar'))?.api ?? null,
    );
    const sheets = once(async () => (await googleFor(d, accountId, 'google-sheets'))?.api ?? null);
    for (const site of await core.listSitesForAccount(accountId)) {
      if (site.status !== 'claimed') continue;
      // Each service on its own: one that fails does not hold back the others.
      for (const work of [
        chatAt === undefined ? null : () => toTelegram(site, chat, chatAt),
        calendarAt === undefined ? null : () => toCalendar(site, calendar),
        sheetsAt === undefined ? null : () => toSheet(site, sheets, sheetsAt),
      ]) {
        try {
          await work?.();
        } catch (e) {
          total.failed++;
          console.error('connectors', site.id, e instanceof Error ? e.message : e);
        }
      }
    }
  }

  /** The later of "switched on" and "connected": what is older is known, not news. */
  async function startingPoint(site: Site, id: 'telegram' | 'sheets', connectedAt: number) {
    const saved = await c.get(site.id, id);
    const since = Math.max(saved.since, connectedAt);
    if (saved.seeded !== since) {
      await c.seed(site.id, id, since);
      await c.mark(site.id, id, 'seeded', since);
    }
    return since;
  }

  async function toTelegram(site: Site, chat: () => Promise<string | null>, connectedAt: number) {
    const on = (await c.get(site.id, 'telegram')).config;
    const since = await startingPoint(site, 'telegram', connectedAt);
    const send = async (item: PendingItem, words: string) => {
      const to = await chat();
      if (to)
        await deliver(site, 'telegram', item, () => sendText(d.telegramToken!, to, words, d.fetch));
    };
    if (on.bookings) {
      const items = await c.pending(site.id, 'telegram', 'booking', since);
      const zone = items.length ? await zoneOf(core, site.id) : 'UTC';
      for (const i of items) await send(i, asText(site, booking(i, zone)));
    }
    if (on.quotes)
      for (const i of await c.pending(site.id, 'telegram', 'quote', since))
        await send(i, asText(site, quote(i)));
    if (on.messages)
      for (const i of await c.pending(site.id, 'telegram', 'message', since))
        await send(i, asText(site, message(i)));
    if (on.approvals)
      for (const i of await c.pending(site.id, 'telegram', 'approval', since))
        await send(
          i,
          `Your agent is waiting for your OK to publish ${site.name}: ${str(i.data.message)}\n${d.dash}/dashboard/${site.id}/review`,
        );
  }

  async function toCalendar(site: Site, api: () => Promise<GoogleApi | null>) {
    const saved = await c.get(site.id, 'calendar');
    const now = clock();
    if (now - saved.syncedAt >= BUSY_EVERY_MS) await refreshSiteBusy(d, api, site);
    const items = saved.config.events ? await c.pending(site.id, 'calendar', 'booking', 0, 20) : [];
    // Erased visitor data is taken out whether or not new bookings are still being added.
    const gone = [];
    for (const g of await c.erased(site.id)) {
      const start = Number(g.state.split(':')[1] || now);
      if (!saved.externalId || start < now - KEPT_IN_CALENDAR_MS)
        await c.forget(site.id, 'calendar', g.ref);
      else gone.push(g);
    }
    if (!items.length && !gone.length) return;
    const google = await api();
    if (!google) return;
    let calendar = saved.externalId;
    if (!calendar) {
      calendar = await google.createCalendar(`Eolian: ${site.name}`);
      await c.mark(site.id, 'calendar', 'external_id', calendar);
    }
    const eventId = async (ref: string) => (await sha256Hex(ref)).slice(0, 40);
    for (const i of items) {
      const b = i.data;
      await deliver(site, 'calendar', i, async () => {
        const id = await eventId(i.ref);
        if (b.status === 'cancelled') return google.deleteEvent(calendar, id);
        await google.putEvent(calendar, id, {
          summary: `${str(b.service_name)}: ${str(b.name)}`,
          description: [str(b.staff_name), str(b.email), str(b.phone), str(b.note)]
            .filter(Boolean)
            .join('\n'),
          start: { dateTime: new Date(Number(b.start_at)).toISOString() },
          end: { dateTime: new Date(Number(b.end_at)).toISOString() },
        });
      });
    }
    for (const g of gone) {
      if (left <= 0 || share <= 0 || halted.has('calendar')) break;
      left--;
      share--;
      try {
        await google.deleteEvent(calendar, await eventId(g.ref));
        await c.forget(site.id, 'calendar', g.ref);
      } catch (e) {
        total.failed++;
        const weight = await refused(site, 'calendar', e);
        if (weight) await c.failed(site.id, 'calendar', g.ref, 'gone', weight);
      }
    }
  }

  async function toSheet(site: Site, api: () => Promise<GoogleApi | null>, connectedAt: number) {
    const saved = await c.get(site.id, 'sheets');
    if (!saved.config.enabled) return;
    const since = await startingPoint(site, 'sheets', connectedAt);
    const zone = await zoneOf(core, site.id);
    const items: [PendingItem, Told][] = [
      ...(await c.pending(site.id, 'sheets', 'booking', since)).map((i): [PendingItem, Told] => [
        i,
        booking(i, zone),
      ]),
      ...(await c.pending(site.id, 'sheets', 'quote', since)).map((i): [PendingItem, Told] => [
        i,
        quote(i),
      ]),
      ...(await c.pending(site.id, 'sheets', 'message', since)).map((i): [PendingItem, Told] => [
        i,
        message(i),
      ]),
    ];
    if (!items.length) return;
    const google = await api();
    if (!google) return;
    let sheet = saved.externalId;
    if (!sheet) {
      sheet = await google.createSheet(`Eolian: ${site.name}`, SHEET_HEADER);
      await c.mark(site.id, 'sheets', 'external_id', sheet);
    }
    for (const [i, t] of items) {
      const at = new Date(clock()).toISOString().slice(0, 16).replace('T', ' ');
      await deliver(site, 'sheets', i, () =>
        google.appendRows(sheet, [
          [at, t.happened, t.when, t.what, t.name, t.email, t.phone, t.note],
        ]),
      );
    }
  }
}
