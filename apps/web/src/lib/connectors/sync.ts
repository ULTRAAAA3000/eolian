/**
 * Sends what is new on the sites to the services their owners connected. It compares rows with
 * a ledger of what was sent, so every way a booking changes is covered by one place. Run by the
 * cron in apps/serve; busy times are also refreshed when a visitor looks for a free time.
 * Used by both Workers, hence no web-only imports.
 */
import { formatWhen, type ConnectorId, type Core, type PendingItem, type Site } from '@eolian/core';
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
/** Sends in one run, all accounts together. The rest goes with the next minute's run. */
const PER_RUN = 100;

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
async function refreshSiteBusy(d: SyncDeps, api: GoogleApi, site: Site): Promise<void> {
  const now = (d.now ?? Date.now)();
  const slot = await d.core.getSlot(site.id);
  const { config } = await d.core.connectors.get(site.id, 'calendar');
  if (!slot?.enabled || !config.busy) {
    await d.core.connectors.replaceBusy(site.id, '', []);
    return;
  }
  // Marked first: a calendar that fails is asked again later, not on every visit.
  await d.core.connectors.mark(site.id, 'calendar', 'synced_at', now);
  const days = Math.min(slot.config.horizon + 1, 90);
  const busy = await api.busy(now, now + days * DAY);
  const person = slot.config.staff.some((p) => p.id === config.person) ? config.person : '';
  await d.core.connectors.replaceBusy(site.id, person, busy);
}

/** Before showing free times: read the calendar again if what is known is a minute old. */
export async function refreshBusy(d: SyncDeps, site: Site): Promise<void> {
  if (!site.accountId) return;
  const now = (d.now ?? Date.now)();
  const { syncedAt, config } = await d.core.connectors.get(site.id, 'calendar');
  if (!config.busy || now - syncedAt < BUSY_WHEN_LOOKING_MS) return;
  const google = await googleFor(d, site.accountId, 'google-calendar');
  if (google) await refreshSiteBusy(d, google.api, site);
}

export async function runConnectors(d: SyncDeps): Promise<{ sent: number; failed: number }> {
  const { core } = d;
  const c = core.connectors;
  const total = { sent: 0, failed: 0 };
  let left = PER_RUN;

  /** One item: send, then note it. A crash between the two sends it twice, never loses it. */
  async function deliver(
    site: Site,
    id: ConnectorId,
    item: PendingItem,
    send: () => Promise<unknown>,
  ) {
    if (left <= 0) return;
    left--;
    try {
      await send();
      await c.sent(site.id, id, item.ref, item.state);
      total.sent++;
    } catch (e) {
      total.failed++;
      if (e instanceof TelegramError && e.status === 403) {
        await markBroken(d, site.accountId!, 'telegram');
        return;
      }
      // Busy servers are waited out; only a refusal of this very item counts against it.
      const status = e instanceof GoogleError || e instanceof TelegramError ? e.status : 0;
      if (status >= 400 && status < 500 && status !== 429) await c.failed(site.id, id, item.ref);
    }
  }

  for (const accountId of await c.accounts(['google-calendar', 'google-sheets', 'telegram'])) {
    const chat = d.telegramToken ? await connection(d, accountId, 'telegram') : null;
    const calendar = await googleFor(d, accountId, 'google-calendar');
    const sheets = await googleFor(d, accountId, 'google-sheets');
    if (!chat && !calendar && !sheets) continue;
    for (const site of await core.listSitesForAccount(accountId)) {
      if (site.status !== 'claimed') continue;
      try {
        if (chat) await toTelegram(site, chat.secret, chat.row.connectedAt);
        if (calendar) await toCalendar(site, calendar.api);
        if (sheets) await toSheet(site, sheets.api, sheets.connectedAt);
      } catch (e) {
        total.failed++;
        console.error('connectors', site.id, e instanceof Error ? e.message : e);
      }
    }
  }
  return total;

  async function toTelegram(site: Site, chat: string, connectedAt: number) {
    const saved = await c.get(site.id, 'telegram');
    const since = Math.max(saved.since, connectedAt);
    const on = saved.config;
    const send = (text: string) => sendText(d.telegramToken!, chat, text, d.fetch);
    if (on.bookings) {
      const items = await c.pending(site.id, 'telegram', 'booking', since);
      const zone = items.length ? await zoneOf(core, site.id) : 'UTC';
      for (const i of items)
        await deliver(site, 'telegram', i, () => send(asText(site, booking(i, zone))));
    }
    if (on.quotes)
      for (const i of await c.pending(site.id, 'telegram', 'quote', since))
        await deliver(site, 'telegram', i, () => send(asText(site, quote(i))));
    if (on.messages)
      for (const i of await c.pending(site.id, 'telegram', 'message', since))
        await deliver(site, 'telegram', i, () => send(asText(site, message(i))));
    if (on.approvals)
      for (const i of await c.pending(site.id, 'telegram', 'approval', since))
        await deliver(site, 'telegram', i, () =>
          send(
            `Your agent is waiting for your OK to publish ${site.name}: ${str(i.data.message)}\n${d.dash}/dashboard/${site.id}/review`,
          ),
        );
  }

  async function toCalendar(site: Site, api: GoogleApi) {
    const saved = await c.get(site.id, 'calendar');
    const now = (d.now ?? Date.now)();
    if (now - saved.syncedAt >= BUSY_EVERY_MS) await refreshSiteBusy(d, api, site);
    if (!saved.config.events) return;
    const items = await c.pending(site.id, 'calendar', 'booking', 0, 20);
    const gone = await c.erased(site.id);
    if (!items.length && !gone.length) return;
    let calendar = saved.externalId;
    if (!calendar) {
      calendar = await api.createCalendar(`Eolian: ${site.name}`);
      await c.mark(site.id, 'calendar', 'external_id', calendar);
    }
    const eventId = async (ref: string) => (await sha256Hex(ref)).slice(0, 40);
    for (const i of items) {
      const b = i.data;
      await deliver(site, 'calendar', i, async () => {
        const id = await eventId(i.ref);
        if (b.status === 'cancelled') return api.deleteEvent(calendar, id);
        try {
          await api.putEvent(calendar, id, {
            summary: `${str(b.service_name)}: ${str(b.name)}`,
            description: [str(b.staff_name), str(b.email), str(b.phone), str(b.note)]
              .filter(Boolean)
              .join('\n'),
            start: { dateTime: new Date(Number(b.start_at)).toISOString() },
            end: { dateTime: new Date(Number(b.end_at)).toISOString() },
          });
        } catch (e) {
          // The owner deleted our calendar: make a new one with the next run.
          if (e instanceof GoogleError && e.status === 404)
            await c.mark(site.id, 'calendar', 'external_id', '');
          throw e;
        }
      });
    }
    for (const ref of gone) {
      if (left <= 0) break;
      left--;
      try {
        await api.deleteEvent(calendar, await eventId(ref));
        await c.forget(site.id, 'calendar', ref);
      } catch {
        await c.failed(site.id, 'calendar', ref);
      }
    }
  }

  async function toSheet(site: Site, api: GoogleApi, connectedAt: number) {
    const saved = await c.get(site.id, 'sheets');
    if (!saved.config.enabled) return;
    const since = Math.max(saved.since, connectedAt);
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
    let sheet = saved.externalId;
    if (!sheet) {
      sheet = await api.createSheet(`Eolian: ${site.name}`, SHEET_HEADER);
      await c.mark(site.id, 'sheets', 'external_id', sheet);
    }
    for (const [i, t] of items) {
      const at = new Date((d.now ?? Date.now)()).toISOString().slice(0, 16).replace('T', ' ');
      await deliver(site, 'sheets', i, async () => {
        try {
          await api.appendRows(sheet, [
            [at, t.happened, t.when, t.what, t.name, t.email, t.phone, t.note],
          ]);
        } catch (e) {
          if (e instanceof GoogleError && e.status === 404)
            await c.mark(site.id, 'sheets', 'external_id', '');
          throw e;
        }
      });
    }
  }
}
