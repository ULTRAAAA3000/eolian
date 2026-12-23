import { describe, expect, it } from 'vitest';
import { applyMigrations, callTool, createCore, MemoryBlobStore } from '@eolian/core';
import { googleCalendar, googleSheets } from '../src/lib/extensions/defs/google';
import { handleSlot, type SlotDeps } from '../src/lib/slot/api';
import { switchBooking } from '../src/lib/slot/owner';
import { handleUpdate, startLink } from '../src/lib/connectors/link';
import { refreshBusy, runConnectors, type SyncDeps } from '../src/lib/connectors/sync';
import { webhookSecret } from '../src/lib/connectors/telegram';
import { createVault } from '../src/lib/extensions/vault';
import { sqliteD1 } from './support';

const ORIGIN = 'https://eolian.test';
const HOUR = 3_600_000;
const HOURS = Object.fromEntries(
  ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'].map((d) => [d, '09:00-17:00']),
);
const BOT = { token: 'T', bot: 'eolian_test_bot' };

interface Call {
  method: string;
  url: string;
  body: Record<string, unknown> | string | null;
}

async function world() {
  const db = sqliteD1();
  await applyMigrations(db);
  const clock = { now: Date.parse('2027-03-01T06:00:00Z') };
  let n = 0;
  const core = createCore({
    db,
    blobs: new MemoryBlobStore(),
    runtime: { now: () => clock.now, id: (p) => `${p}_${(++n).toString(16).padStart(10, '0')}` },
  });
  const owner = await core.upsertAccount({ googleSub: 'g', email: 'owner@example.com' });
  const vault = (await createVault('a-test-secret-of-enough-length'))!;
  const calls: Call[] = [];
  const google = { busy: [] as { start: string; end: string }[], status: 200, token: 200 };
  const fetcher = (async (url: string, init: RequestInit) => {
    const raw = String(init.body ?? '');
    calls.push({
      method: init.method ?? 'GET',
      url,
      body: raw.startsWith('{') ? (JSON.parse(raw) as Record<string, unknown>) : raw,
    });
    const answer = (status: number, body: object) => Response.json(body, { status });
    if (url.includes('oauth2.googleapis.com/token'))
      return google.token === 200
        ? answer(200, { access_token: 'a' })
        : answer(400, { error: 'invalid_grant' });
    if (url.includes('api.telegram.org')) return answer(200, { ok: true });
    if (google.status !== 200) return answer(google.status, {});
    if (url.endsWith('/freeBusy'))
      return answer(200, { calendars: { primary: { busy: google.busy } } });
    if (url.endsWith('/calendars')) return answer(200, { id: 'cal1' });
    if (url.endsWith('/spreadsheets')) return answer(200, { spreadsheetId: 'sheet1' });
    return answer(200, {});
  }) as unknown as typeof fetch;
  const sync: SyncDeps = {
    core,
    vault,
    dash: 'https://dash.test',
    google: { clientId: 'c', clientSecret: 's' },
    telegramToken: BOT.token,
    fetch: fetcher,
    now: () => clock.now,
  };
  const site = await core.connectSite({
    url: 'blue-door.example',
    name: 'Blue Door',
    accountId: owner.id,
  });
  await core.setExtensionConnection(owner.id, 'slot', { sealed: 'builtin' });
  const config = await core.saveSlotConfig(site.id, {
    timezone: 'UTC',
    services: [{ name: 'Haircut', minutes: 60 }],
    staff: [{ name: 'Jana', hours: HOURS }],
    step: 60,
    notice: 0,
  });
  await switchBooking(core, ORIGIN, site, true);
  /** "google" connects both Google extensions. */
  const connect = async (service: 'google' | 'telegram', secret: string) => {
    const ids = service === 'google' ? ['google-calendar', 'google-sheets'] : ['telegram'];
    for (const id of ids)
      await core.setExtensionConnection(owner.id, id, {
        sealed: await vault.seal(owner.id, id, secret),
      });
  };
  const book = async (start: number, name = 'Ann', note = '') => {
    const { booking } = await core.holdBooking(site.id, config, {
      serviceId: 'haircut',
      start,
      name,
      email: `${name.toLowerCase()}@example.com`,
      note,
    });
    await core.confirmBooking(booking);
    return (await core.getBooking(site.id, booking.id))!;
  };
  const free = async () => {
    const days = await core.freeTimes(site.id, config, {
      serviceId: 'haircut',
      from: '2027-03-02',
      days: 1,
    });
    return (days['2027-03-02'] ?? []).map((t) => new Date(t.start).getUTCHours());
  };
  const to = (part: string) => calls.filter((c) => c.url.includes(part));
  return {
    core,
    db,
    owner,
    site,
    config,
    sync,
    calls,
    google,
    clock,
    connect,
    book,
    free,
    to,
    vault,
    fetcher,
  };
}

const TOMORROW_10 = Date.parse('2027-03-02T10:00:00Z');

describe('connectors', () => {
  it('tell a new booking once, then its move and cancellation, and mirror it', async () => {
    const w = await world();
    await w.connect('google', 'refresh');
    await w.connect('telegram', '42');
    w.clock.now += 60_000;
    const b = await w.book(TOMORROW_10);
    expect(await runConnectors(w.sync)).toEqual({ sent: 2, failed: 0 });
    expect((w.to('sendMessage')[0]!.body as { text: string }).text).toContain('New booking');
    const events = () => w.to('/calendars/cal1/events');
    expect((events()[0]!.body as { summary: string }).summary).toBe('Haircut: Ann');
    // Nothing new, nothing sent.
    w.clock.now += 60_000;
    expect(await runConnectors(w.sync)).toEqual({ sent: 0, failed: 0 });

    await w.core.moveBooking(b, w.config, TOMORROW_10 + 2 * HOUR);
    await runConnectors(w.sync);
    expect((w.to('sendMessage')[1]!.body as { text: string }).text).toContain('Moved');
    await w.core.cancelBooking(w.site.id, b.id);
    w.clock.now += 1000;
    await runConnectors(w.sync);
    expect((w.to('sendMessage')[2]!.body as { text: string }).text).toContain('Cancelled');
    expect(events().at(-1)!.method).toBe('DELETE');
  });

  it('take erased bookings out of the calendar', async () => {
    const w = await world();
    await w.connect('google', 'refresh');
    const b = await w.book(TOMORROW_10);
    await runConnectors(w.sync);
    await w.core.deleteBooking(w.site.id, b.id);
    await runConnectors(w.sync);
    expect(w.to('/calendars/cal1/events').at(-1)!.method).toBe('DELETE');
  });

  it('close the busy times of the owner calendar, and open them again', async () => {
    const w = await world();
    await w.connect('google', 'refresh');
    w.google.busy = [{ start: '2027-03-02T10:00:00Z', end: '2027-03-02T12:00:00Z' }];
    await runConnectors(w.sync);
    expect(await w.free()).not.toContain(10);
    expect(await w.free()).not.toContain(11);
    expect(await w.free()).toContain(12);
    await expect(w.book(TOMORROW_10)).rejects.toThrow();
    // They are not the owner's own closed times.
    expect(await w.core.listTimeOff(w.site.id)).toEqual([]);

    // A visitor looking sees the calendar as it is now, at most a minute old.
    w.google.busy = [];
    await refreshBusy(w.sync, w.site);
    expect(await w.free()).not.toContain(10);
    w.clock.now += 61_000;
    await refreshBusy(w.sync, w.site);
    expect(await w.free()).toContain(10);
  });

  it('keep the last busy times when Google does not answer', async () => {
    const w = await world();
    await w.connect('google', 'refresh');
    w.google.busy = [{ start: '2027-03-02T10:00:00Z', end: '2027-03-02T11:00:00Z' }];
    await runConnectors(w.sync);
    w.google.status = 500;
    w.clock.now += 10 * 60_000;
    await runConnectors(w.sync);
    expect(await w.free()).not.toContain(10);
  });

  it('stop and say so when the access was withdrawn', async () => {
    const w = await world();
    await w.connect('google', 'refresh');
    w.google.token = 400;
    await runConnectors(w.sync);
    const conn = (await w.core.listExtensionConnections(w.owner.id)).find(
      (c) => c.extensionId === 'google-calendar',
    );
    expect(conn?.meta.broken).toBe(true);
  });

  it('log to a spreadsheet as text, only from when it was switched on', async () => {
    const w = await world();
    await w.connect('google', 'refresh');
    await w.book(TOMORROW_10, 'Old');
    w.clock.now += 60_000;
    await w.core.connectors.save(w.site.id, 'sheets', { enabled: true });
    w.clock.now += 60_000;
    await w.core.recordSubmission(w.site.id, 'contact', {
      name: '=HYPERLINK("x")',
      message: 'hi',
    });
    await runConnectors(w.sync);
    const rows = w.to(':append');
    expect(rows).toHaveLength(1);
    expect(rows[0]!.url).toContain('values/A1:append?valueInputOption=RAW');
    expect(JSON.stringify(rows[0]!.body)).not.toContain('Old');
    // The header went in with the new sheet.
    const made = w.calls.find((c) => c.url.endsWith('/spreadsheets'))!;
    expect(JSON.stringify(made.body)).toContain('What happened');
  });

  it('give up on an item the service refuses, without blocking others', async () => {
    const w = await world();
    await w.connect('google', 'refresh');
    await w.core.connectors.save(w.site.id, 'calendar', { busy: false });
    await w.book(TOMORROW_10);
    await runConnectors(w.sync);
    await w.book(TOMORROW_10 + 2 * HOUR, 'Bea');
    w.google.status = 400;
    for (let i = 0; i < 9; i++) {
      w.clock.now += 7 * HOUR;
      w.clock.now = Math.min(w.clock.now, TOMORROW_10);
      await runConnectors(w.sync);
    }
    expect(w.to('/calendars/cal1/events').length).toBeGreaterThan(1);
    expect(w.to('/calendars/cal1/events').length).toBeLessThanOrEqual(1 + 5);
  });

  it('send once when two runs overlap', async () => {
    const w = await world();
    await w.connect('google', 'refresh');
    await w.connect('telegram', '42');
    await w.core.connectors.save(w.site.id, 'sheets', { enabled: true });
    w.clock.now += 1000;
    await w.book(TOMORROW_10);
    await Promise.all([runConnectors(w.sync), runConnectors(w.sync)]);
    expect(w.to('sendMessage')).toHaveLength(1);
    expect(w.to('/calendars').filter((c) => c.url.endsWith('/calendars'))).toHaveLength(1);
    expect(w.to('/spreadsheets').filter((c) => c.url.endsWith('/spreadsheets'))).toHaveLength(1);
  });

  it('wait longer after each send that got no answer', async () => {
    const w = await world();
    await w.connect('telegram', '42');
    w.clock.now += 1000;
    await w.book(TOMORROW_10);
    let tries = 0;
    w.sync.fetch = (async () => {
      tries++;
      throw new Error('timeout');
    }) as unknown as typeof fetch;
    for (let minute = 0; minute < 20; minute++) {
      await runConnectors(w.sync);
      w.clock.now += 60_000;
    }
    // At 0, 1, 3, 7 and 15 minutes, not every minute.
    expect(tries).toBe(5);
  });

  it('lose nothing while the service refuses the whole account', async () => {
    const w = await world();
    await w.connect('google', 'refresh');
    await w.core.connectors.save(w.site.id, 'calendar', { busy: false });
    await w.book(TOMORROW_10);
    w.google.status = 403;
    for (let i = 0; i < 8; i++) {
      w.clock.now += 60_000;
      await runConnectors(w.sync);
    }
    w.google.status = 200;
    await runConnectors(w.sync);
    expect(await runConnectors(w.sync)).toEqual({ sent: 0, failed: 0 });
    expect(w.to('/calendars/cal1/events')).toHaveLength(1);
  });

  it('tell a cancellation of a booking made before the service was connected', async () => {
    const w = await world();
    const booking = await w.book(TOMORROW_10);
    w.clock.now += 60_000;
    await w.connect('telegram', '42');
    w.clock.now += 60_000;
    await runConnectors(w.sync);
    expect(w.to('sendMessage')).toEqual([]);
    await w.core.cancelBooking(w.site.id, booking.id);
    await runConnectors(w.sync);
    expect(JSON.stringify(w.to('sendMessage')[0]!.body)).toContain('Cancelled');
  });

  it('keep the choices and add nothing twice after disconnecting and connecting again', async () => {
    const w = await world();
    await w.connect('google', 'refresh');
    await w.core.connectors.save(w.site.id, 'sheets', { enabled: true });
    await w.core.connectors.save(w.site.id, 'calendar', { busy: false });
    await w.book(TOMORROW_10);
    await runConnectors(w.sync);
    await w.core.connectors.disconnect(w.owner.id, ['calendar', 'sheets']);
    w.clock.now += 60_000;
    await w.connect('google', 'refresh2');
    await runConnectors(w.sync);
    expect((await w.core.connectors.get(w.site.id, 'sheets')).config.enabled).toBe(true);
    expect((await w.core.connectors.get(w.site.id, 'calendar')).config.busy).toBe(false);
    expect(w.to('/calendars/cal1/events')).toHaveLength(1);
  });

  it('send nothing for switched-off kinds', async () => {
    const w = await world();
    await w.connect('telegram', '42');
    await w.core.connectors.save(w.site.id, 'telegram', { bookings: false });
    w.clock.now += 1000;
    await w.book(TOMORROW_10);
    await runConnectors(w.sync);
    expect(w.to('sendMessage')).toEqual([]);
    await expect(w.core.connectors.save(w.site.id, 'telegram', { other: true })).rejects.toThrow();
    await expect(
      w.core.connectors.save(w.site.id, 'telegram', { bookings: 'yes' }),
    ).rejects.toThrow();
  });

  it('link a chat with a one-time code, only for Telegram and only in private', async () => {
    const w = await world();
    const link = await startLink(w.core, w.owner.id, BOT, ORIGIN, w.fetcher);
    const code = new URL(link).searchParams.get('start')!;
    const post = async (text: string, type = 'private', secret?: string) =>
      handleUpdate(
        new Request(`${ORIGIN}/api/telegram`, {
          method: 'POST',
          headers: {
            'x-telegram-bot-api-secret-token': secret ?? (await webhookSecret(BOT.token)),
          },
          body: JSON.stringify({ message: { text, chat: { id: 7, type } } }),
        }),
        { core: w.core, vault: w.vault, bot: BOT, fetch: w.fetcher },
      );
    const linked = async () =>
      (await w.core.listExtensionConnections(w.owner.id)).some((c) => c.meta.linked);
    expect((await post(`/start ${code}`, 'private', 'wrong')).status).toBe(403);
    await post(`/start ${code}`, 'group');
    expect(await linked()).toBe(false);
    await post(`/start ${code}`);
    expect(await linked()).toBe(true);
    const messages = w.to('sendMessage').length;
    await post(`/start ${code}`);
    expect((w.to('sendMessage')[messages]!.body as { text: string }).text).toContain('press Link');
  });

  it('keep the Google grant while the other Google extension uses it', async () => {
    const w = await world();
    await w.connect('google', 'refresh');
    const ctx = { secret: 'refresh', accountId: w.owner.id, core: w.core, fetch: w.fetcher };
    await googleCalendar.onDisconnect!(ctx);
    expect(w.to('/revoke')).toEqual([]);
    await w.core.removeExtensionConnection(w.owner.id, 'google-calendar');
    await googleSheets.onDisconnect!(ctx);
    expect(w.to('/revoke')).toHaveLength(1);
  });

  it('are set by the agent without ever showing a key', async () => {
    const w = await world();
    await w.connect('google', 'super-secret-refresh');
    const ctx = {
      core: w.core,
      accountId: w.owner.id,
      resolveSite: async () => w.core.getSite(w.site.id),
      urls: {
        live: () => '',
        connectors: () => ({
          calendar: 'https://dash.test/c',
          sheets: 'https://dash.test/s',
          telegram: 'https://dash.test/t',
        }),
      },
    };
    const set = await callTool(ctx, 'connectors_set', {
      connector: 'calendar',
      settings: { person: 'jana', events: false },
    });
    expect(set.structuredContent).toMatchObject({ connected: true, config: { events: false } });
    const got = await callTool(ctx, 'connectors_get', {});
    expect(JSON.stringify(got)).not.toContain('super-secret');
    expect(JSON.stringify(got)).not.toContain('v1.');
  });

  it('serve the public times with a fresh calendar, and without one when it fails', async () => {
    const w = await world();
    const deps: SlotDeps = {
      core: w.core,
      mailer: { send: async () => ({ status: 'sent' }) },
      mailEnabled: true,
      origin: ORIGIN,
      now: () => w.clock.now,
      refreshBusy: async () => {
        throw new Error('down');
      },
    };
    const res = await handleSlot(
      new Request(`${ORIGIN}/api/slot/${w.site.slug}/times?service=haircut&from=2027-03-02`),
      w.site.slug,
      'times',
      deps,
    );
    expect(res.status).toBe(200);
  });
});
