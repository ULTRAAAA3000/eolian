import { describe, expect, it } from 'vitest';
import { sqliteD1 } from './support';
import { ensureSchema } from '../src/lib/waitlist/db';
import { listSubscribers, waitlistOverview } from '../src/lib/waitlist/admin';
import { collectHealth, cronHealth } from '../src/lib/admin/health';

const NOW = 1_800_000_000_000;
const job = (lastRunAt: number, over = {}) => ({
  job: 'live_check',
  lastRunAt,
  lastOk: true,
  lastSummary: '',
  lastError: null,
  runs: 5,
  failures: 0,
  lastFailureAt: null,
  ...over,
});

describe('waitlist admin', () => {
  it('summarises status, unsent confirmations and signups per day, and searches', async () => {
    const db = sqliteD1() as never;
    await ensureSchema(db);
    const ins = (email: string, status: string, sent: number | null, at: number, source = 'web') =>
      (db as ReturnType<typeof sqliteD1>)
        .prepare(
          `INSERT INTO subscribers (email, status, source, unsubscribe_token, confirm_sent_at, created_at) VALUES (?,?,?,?,?,?)`,
        )
        .bind(email, status, source, 'u' + email, sent, at)
        .run();
    await ins('a@x.co', 'pending', null, NOW);
    await ins('b@x.co', 'pending', NOW, NOW);
    await ins('c@x.co', 'confirmed', NOW, NOW - 86_400_000, 'hero');
    const o = await waitlistOverview(db, NOW, 7);
    expect(o.byStatus).toMatchObject({ pending: 2, confirmed: 1, unsubscribed: 0 });
    expect(o.unsent).toBe(1);
    expect(o.perDay).toHaveLength(7);
    expect(o.perDay.at(-1)!.count).toBe(2);
    expect(o.bySource.map((s) => s.source).sort()).toEqual(['hero', 'web']);
    expect((await listSubscribers(db, { q: 'a@' })).rows).toHaveLength(1);
    expect((await listSubscribers(db, { q: '%' })).rows).toHaveLength(0);
    expect((await listSubscribers(db, { status: 'confirmed' })).rows[0]!.email).toBe('c@x.co');
  });
});

describe('health', () => {
  it('judges the cron heartbeat by age', () => {
    expect(cronHealth([], NOW).state).toBe('off');
    expect(cronHealth([job(NOW - 30_000)], NOW).state).toBe('ok');
    expect(cronHealth([job(NOW - 5 * 60_000)], NOW).state).toBe('warn');
    expect(cronHealth([job(NOW - 30 * 60_000)], NOW).state).toBe('bad');
  });

  it('reports configuration without leaking values and flags unreachable storage', async () => {
    const items = await collectHealth({
      env: { RESEND_API_KEY: 'super-secret', WAITLIST_DB: {} },
      jobs: [job(NOW - 10_000, { lastFailureAt: NOW - 1000, lastError: 'boom' })],
      now: NOW,
      pingDb: async () => {},
      pingFiles: async () => {
        throw new Error('binding missing');
      },
      totpOn: false,
    });
    const by = Object.fromEntries(items.map((i) => [i.id, i]));
    expect(by.d1!.state).toBe('ok');
    expect(by.r2!.state).toBe('bad');
    expect(by.resend!.state).toBe('ok');
    expect(by.google!.state).toBe('off');
    expect(by.totp!.state).toBe('warn');
    expect(by.jobfail!.state).toBe('bad');
    expect(JSON.stringify(items)).not.toContain('super-secret');
  });
});

describe('extension settings', () => {
  it('flags missing and malformed values without leaking them', async () => {
    const { extensionSettingsHealth } = await import('../src/lib/admin/settings');
    const by = (env: Record<string, unknown>) =>
      Object.fromEntries(extensionSettingsHealth(env).map((i) => [i.id, i]));
    expect(by({})['ext:EXTENSIONS_SECRET']!.state).toBe('bad');
    expect(by({ EXTENSIONS_SECRET: 'short-secret-value' })['ext:EXTENSIONS_SECRET']!.state).toBe(
      'bad',
    );
    const ok = by({ EXTENSIONS_SECRET: 'x'.repeat(40), SITES_DOMAIN: 'eolian.fyi' });
    expect(ok['ext:EXTENSIONS_SECRET']!.state).toBe('ok');
    expect(ok['ext:SITES_DOMAIN']!.state).toBe('ok');
    expect(by({ SITES_DOMAIN: 'https://eolian.fyi/' })['ext:SITES_DOMAIN']!.state).toBe('bad');
    expect(JSON.stringify(by({ EXTENSIONS_SECRET: 'short-secret-value' }))).not.toContain(
      'short-secret-value',
    );
  });

  it('lists every extension setting in .dev.vars.example', async () => {
    const { EXTENSION_SETTINGS } = await import('../src/lib/admin/settings');
    const { readFileSync } = await import('node:fs');
    const example = readFileSync(new URL('../.dev.vars.example', import.meta.url), 'utf8');
    for (const s of EXTENSION_SETTINGS) expect(example).toContain(`${s.name}=`);
  });
});
