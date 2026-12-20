import { describe, expect, it } from 'vitest';
import { setup } from './helpers';

describe('admin ops', () => {
  it('tracks job health: heartbeat always, events only for failures and real work', async () => {
    const { core } = await setup();
    const a = core.admin;
    await a.recordJobRun('live_check', { ok: true, summary: { checked: 0 } });
    await a.recordJobRun('live_check', { ok: true, summary: { checked: 2 }, notable: true });
    await a.recordJobRun('purge', { ok: false, error: 'D1 down' });
    const jobs = await a.listJobs();
    const live = jobs.find((j) => j.job === 'live_check')!;
    expect(live).toMatchObject({ runs: 2, failures: 0, lastOk: true });
    expect(jobs.find((j) => j.job === 'purge')).toMatchObject({
      failures: 1,
      lastOk: false,
      lastError: 'D1 down',
    });
    const events = await a.listJobEvents();
    expect(events).toHaveLength(2); // the quiet run left no event
    expect((await a.listJobEvents({ failuresOnly: true }))[0]!.job).toBe('purge');
    await a.recordJobRun('purge', { ok: true });
    expect((await a.listJobs()).find((j) => j.job === 'purge')).toMatchObject({
      runs: 2,
      failures: 1,
      lastOk: true,
    });
  });

  it('summarises Doctor usage', async () => {
    const { core } = await setup();
    const a = core.admin;
    await a.recordDoctorEvent({
      outcome: 'scan',
      domain: 'example.com',
      grade: 'healthy',
      score: 90,
    });
    await a.recordDoctorEvent({
      outcome: 'scan',
      domain: 'bad.example',
      grade: 'broken',
      score: 30,
    });
    await a.recordDoctorEvent({ outcome: 'scan', domain: 'x.example', grade: 'unknown', score: 0 });
    await a.recordDoctorEvent({ outcome: 'cached', domain: 'example.com' });
    await a.recordDoctorEvent({ outcome: 'rate_limited' });
    const s = await a.doctorStats(7);
    expect(s.totals).toMatchObject({ scan: 3, cached: 1, rate_limited: 1 });
    expect(s.grades).toMatchObject({ healthy: 1, broken: 1, unknown: 1 });
    expect(s.averageScore).toBe(60); // unknown scans do not drag the average down
    expect(s.perDay).toHaveLength(7);
    expect(s.perDay.at(-1)!.count).toBe(5);
    expect(s.recent[0]!.outcome).toBe('rate_limited');
  });

  it('counts tool calls per tool and day', async () => {
    const { core } = await setup();
    const a = core.admin;
    await a.recordMcpCall('draft_write', true);
    await a.recordMcpCall('draft_write', true);
    await a.recordMcpCall('publish', false);
    const s = await a.mcpStats(5);
    expect(s.tools).toEqual([
      { tool: 'draft_write', calls: 2, errors: 0 },
      { tool: 'publish', calls: 1, errors: 1 },
    ]);
    expect(s.calls).toBe(3);
    expect(s.perDay.at(-1)!.count).toBe(3);
  });
});
