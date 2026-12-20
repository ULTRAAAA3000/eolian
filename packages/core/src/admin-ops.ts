import type { Runtime, SqlDatabase } from './ports';

/**
 * Operational telemetry for the owner admin panel (docs/admin.md, stages 3 and 4): background
 * job health, Site Doctor usage and agent tool calls. Writers are best effort: callers must
 * not let a failed write break the request or the job they describe.
 */

export interface JobState {
  job: string;
  lastRunAt: number;
  lastOk: boolean;
  lastSummary: string;
  lastError: string | null;
  runs: number;
  failures: number;
  lastFailureAt: number | null;
}

export interface JobEvent {
  id: number;
  job: string;
  at: number;
  ok: boolean;
  summary: string;
  error: string | null;
}

export type DoctorOutcomeKind = 'scan' | 'cached' | 'rate_limited' | 'invalid' | 'failed';

export interface DoctorEventInput {
  outcome: DoctorOutcomeKind;
  domain?: string;
  grade?: string;
  score?: number;
}

const DAY = 24 * 60 * 60 * 1000;
const dayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);

function lastDays(now: number, days: number): string[] {
  const out: string[] = [];
  for (let i = days - 1; i >= 0; i--) out.push(dayOf(now - i * DAY));
  return out;
}

export function createAdminOps(db: SqlDatabase, rt: Runtime) {
  // ---- background jobs ------------------------------------------------------------------------

  /**
   * Records one run. `notable` runs (work was done) and failures also get an event row; quiet
   * successes only refresh the heartbeat in job_state.
   */
  async function recordJobRun(
    job: string,
    r: { ok: boolean; summary?: unknown; error?: string; notable?: boolean },
  ): Promise<void> {
    const now = rt.now();
    const summary =
      typeof r.summary === 'string' ? r.summary : r.summary ? JSON.stringify(r.summary) : '';
    const error = r.ok ? null : (r.error ?? 'failed').slice(0, 500);
    const stmts = [
      db
        .prepare(
          `INSERT INTO job_state (job, last_run_at, last_ok, last_summary, last_error, runs, failures, last_failure_at)
           VALUES (?1, ?2, ?3, ?4, ?5, 1, ?6, ?7)
           ON CONFLICT (job) DO UPDATE SET last_run_at = ?2, last_ok = ?3, last_summary = ?4,
             last_error = ?5, runs = runs + 1, failures = failures + ?6,
             last_failure_at = CASE WHEN ?3 = 0 THEN ?2 ELSE last_failure_at END`,
        )
        .bind(
          job,
          now,
          r.ok ? 1 : 0,
          summary.slice(0, 500),
          error,
          r.ok ? 0 : 1,
          r.ok ? null : now,
        ),
    ];
    if (!r.ok || r.notable) {
      stmts.push(
        db
          .prepare(`INSERT INTO job_events (job, at, ok, summary, error) VALUES (?,?,?,?,?)`)
          .bind(job, now, r.ok ? 1 : 0, summary.slice(0, 500), error),
        db.prepare(`DELETE FROM job_events WHERE at < ?`).bind(now - 30 * DAY),
      );
    }
    await db.batch(stmts);
  }

  async function listJobs(): Promise<JobState[]> {
    const rows = (
      await db.prepare(`SELECT * FROM job_state ORDER BY job`).all<{
        job: string;
        last_run_at: number;
        last_ok: number;
        last_summary: string;
        last_error: string | null;
        runs: number;
        failures: number;
        last_failure_at: number | null;
      }>()
    ).results;
    return rows.map((r) => ({
      job: r.job,
      lastRunAt: r.last_run_at,
      lastOk: Boolean(r.last_ok),
      lastSummary: r.last_summary,
      lastError: r.last_error,
      runs: Number(r.runs),
      failures: Number(r.failures),
      lastFailureAt: r.last_failure_at,
    }));
  }

  async function listJobEvents(opts: { limit?: number; failuresOnly?: boolean } = {}) {
    const rows = (
      await db
        .prepare(
          `SELECT * FROM job_events ${opts.failuresOnly ? 'WHERE ok = 0' : ''} ORDER BY id DESC LIMIT ?`,
        )
        .bind(Math.min(Math.max(opts.limit ?? 50, 1), 200))
        .all<{
          id: number;
          job: string;
          at: number;
          ok: number;
          summary: string;
          error: string | null;
        }>()
    ).results;
    return rows.map((r): JobEvent => ({
      id: r.id,
      job: r.job,
      at: r.at,
      ok: Boolean(r.ok),
      summary: r.summary,
      error: r.error,
    }));
  }

  // ---- Site Doctor ----------------------------------------------------------------------------

  async function recordDoctorEvent(e: DoctorEventInput): Promise<void> {
    await db.batch([
      db
        .prepare(`INSERT INTO doctor_scans (at, outcome, domain, grade, score) VALUES (?,?,?,?,?)`)
        .bind(
          rt.now(),
          e.outcome,
          e.domain?.slice(0, 253) ?? null,
          e.grade ?? null,
          e.score ?? null,
        ),
      // Keep the table bounded: the latest 20,000 events are plenty for the panel.
      db.prepare(`DELETE FROM doctor_scans WHERE id <= (SELECT MAX(id) - 20000 FROM doctor_scans)`),
    ]);
  }

  async function doctorStats(days = 14) {
    const now = rt.now();
    const since = now - days * DAY;
    const rows = (
      await db
        .prepare(
          `SELECT strftime('%Y-%m-%d', at / 1000, 'unixepoch') AS day, outcome, COUNT(*) AS n
           FROM doctor_scans WHERE at >= ? GROUP BY day, outcome`,
        )
        .bind(since)
        .all<{ day: string; outcome: string; n: number }>()
    ).results;
    const perDay = lastDays(now, days).map((day) => {
      const o: Record<string, number> = {};
      for (const r of rows) if (r.day === day) o[r.outcome] = Number(r.n);
      return { day, count: Object.values(o).reduce((a, b) => a + b, 0), outcomes: o };
    });
    const totals: Record<string, number> = {};
    for (const r of rows) totals[r.outcome] = (totals[r.outcome] ?? 0) + Number(r.n);
    const grades: Record<string, number> = {};
    for (const g of (
      await db
        .prepare(
          `SELECT grade, COUNT(*) AS n FROM doctor_scans WHERE at >= ? AND outcome = 'scan' AND grade IS NOT NULL GROUP BY grade`,
        )
        .bind(since)
        .all<{ grade: string; n: number }>()
    ).results) {
      grades[g.grade] = Number(g.n);
    }
    const avg = await db
      .prepare(
        `SELECT AVG(score) AS a FROM doctor_scans WHERE at >= ? AND outcome = 'scan' AND grade IN ('healthy','needs_attention','broken')`,
      )
      .bind(since)
      .first<{ a: number | null }>();
    const recent = (
      await db
        .prepare(
          `SELECT at, outcome, domain, grade, score FROM doctor_scans ORDER BY id DESC LIMIT 30`,
        )
        .all<{
          at: number;
          outcome: string;
          domain: string | null;
          grade: string | null;
          score: number | null;
        }>()
    ).results;
    return {
      perDay,
      totals,
      grades,
      averageScore: avg?.a == null ? null : Math.round(avg.a),
      recent,
    };
  }

  // ---- agent tool calls -----------------------------------------------------------------------

  async function recordMcpCall(tool: string, ok: boolean): Promise<void> {
    await db
      .prepare(
        `INSERT INTO mcp_usage (day, tool, calls, errors) VALUES (?1, ?2, 1, ?3)
         ON CONFLICT (day, tool) DO UPDATE SET calls = calls + 1, errors = errors + ?3`,
      )
      .bind(dayOf(rt.now()), tool.slice(0, 60), ok ? 0 : 1)
      .run();
  }

  async function mcpStats(days = 14) {
    const now = rt.now();
    const since = dayOf(now - (days - 1) * DAY);
    const rows = (
      await db
        .prepare(`SELECT day, tool, calls, errors FROM mcp_usage WHERE day >= ?`)
        .bind(since)
        .all<{ day: string; tool: string; calls: number; errors: number }>()
    ).results;
    const perDay = lastDays(now, days).map((day) => ({
      day,
      count: rows.filter((r) => r.day === day).reduce((a, r) => a + Number(r.calls), 0),
    }));
    const byTool = new Map<string, { calls: number; errors: number }>();
    for (const r of rows) {
      const t = byTool.get(r.tool) ?? { calls: 0, errors: 0 };
      t.calls += Number(r.calls);
      t.errors += Number(r.errors);
      byTool.set(r.tool, t);
    }
    const tools = [...byTool]
      .map(([tool, v]) => ({ tool, ...v }))
      .sort((a, b) => b.calls - a.calls);
    return {
      perDay,
      tools,
      calls: tools.reduce((a, t) => a + t.calls, 0),
      errors: tools.reduce((a, t) => a + t.errors, 0),
    };
  }

  return {
    recordJobRun,
    listJobs,
    listJobEvents,
    recordDoctorEvent,
    doctorStats,
    recordMcpCall,
    mcpStats,
  };
}
