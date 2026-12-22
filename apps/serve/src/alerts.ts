/**
 * Tells the owner when something needs a person: a job that keeps failing, storage or database
 * filling up, a backup that stopped, pages the abuse scan flagged. One email, and the same
 * subject again only after a day.
 */
import { readCursor, writeCursor, type Core } from '@eolian/core';
import type { Mailer } from '../../web/src/lib/waitlist/mailer';
import {
  button,
  esc,
  eyebrow,
  heading,
  paragraph,
  renderLayout,
  textFooter,
} from '../../web/src/lib/waitlist/email/layout';
import type { Env } from './index';

const HOUR = 3600_000;
const REMIND_MS = 24 * HOUR;
const WARN_AT = 0.7;
/** The most one D1 database can hold on the paid plan. */
const D1_MAX_BYTES = 10 * 1024 ** 3;

export interface Problem {
  /** Same kind, same problem: it decides when to remind again. */
  kind: string;
  text: string;
}

const percent = (part: number, whole: number) => `${Math.round((100 * part) / whole)}%`;

export async function findProblems(env: Env, core: Core, now = Date.now()): Promise<Problem[]> {
  const out: Problem[] = [];

  const events = await core.admin.listJobEvents({ limit: 200, failuresOnly: true });
  for (const job of await core.admin.listJobs()) {
    if (job.lastOk) continue;
    // One failure can be a hiccup; two in two hours is not.
    const recent = events.filter((e) => e.job === job.job && e.at > now - 2 * HOUR).length;
    if (recent < 2) continue;
    out.push({
      kind: `job:${job.job}`,
      text: `The background job "${job.job}" keeps failing: ${job.lastError ?? 'no message'}`,
    });
  }

  const limit = (await core.limits.current()).platformStorageBytes;
  const stored = await core.plans.platformBytes();
  if (stored >= limit * WARN_AT) {
    out.push({
      kind: 'storage',
      text: `Stored files are at ${percent(stored, limit)} of the platform limit. Uploads stop for everyone at 100%: raise it in /admin/limits.`,
    });
  }

  // D1 reports the size of the database with every answer.
  const probe = (await env.CMS_DB.prepare('SELECT 1').all()) as { meta?: { size_after?: number } };
  const size = probe.meta?.size_after ?? 0;
  if (size >= D1_MAX_BYTES * WARN_AT) {
    out.push({
      kind: 'database',
      text: `The database is at ${percent(size, D1_MAX_BYTES)} of the 10 GB one D1 database can hold. See docs/operations.md.`,
    });
  }

  if (env.CMS_BACKUP) {
    const last = (await core.admin.listJobs()).find((j) => j.job === 'backup_database');
    if (last && now - last.lastRunAt > 26 * HOUR) {
      out.push({ kind: 'backup', text: 'The database backup has not run for more than a day.' });
    }
  }

  const flags = await env.CMS_DB.prepare(
    `SELECT COUNT(*) AS n FROM abuse_flags WHERE status = 'open'`,
  ).first<{ n: number }>();
  if (flags?.n) {
    out.push({
      kind: 'abuse',
      text: `${flags.n} published site(s) flagged by the abuse scan wait in /admin/moderation.`,
    });
  }
  return out;
}

export async function raiseAlerts(
  env: Env,
  core: Core,
  mailer: Mailer,
  now = Date.now(),
): Promise<{ sent: number }> {
  const to = env.ALERT_EMAIL?.trim();
  if (!to) return { sent: 0 };
  const due: Problem[] = [];
  for (const p of await findProblems(env, core, now)) {
    const last = Number(await readCursor(env.CMS_DB, `alert:${p.kind}`)) || 0;
    if (now - last >= REMIND_MS) due.push(p);
  }
  if (!due.length) return { sent: 0 };

  const siteUrl = (env.SITE_URL || 'https://eolian.app').replace(/\/+$/, '');
  const reason = 'You are getting this because ALERT_EMAIL of Eolian is your address.';
  const subject = `Eolian needs a look: ${due.length === 1 ? due[0]!.kind : `${due.length} things`}`;
  const result = await mailer.send({
    to,
    subject,
    html: renderLayout({
      title: subject,
      preheader: due[0]!.text.slice(0, 120),
      siteUrl,
      reason,
      body: [
        eyebrow('Operations'),
        heading('Something needs <em>you.</em>'),
        ...due.map((p) => paragraph(esc(p.text))),
        button(`${siteUrl}/admin/system`, 'Open the admin panel'),
      ].join('\n'),
    }),
    text: [
      ...due.map((p) => p.text),
      '',
      `${siteUrl}/admin/system`,
      '',
      textFooter({ reason, siteUrl }),
    ].join('\n'),
    idempotencyKey: `alert-${due.map((p) => p.kind).join(',')}-${Math.floor(now / REMIND_MS)}`,
  });
  if (result.status !== 'sent') {
    if (result.status === 'failed') throw new Error(`Alert email failed: ${result.reason}`);
    return { sent: 0 };
  }
  for (const p of due) await writeCursor(env.CMS_DB, `alert:${p.kind}`, String(now));
  return { sent: 1 };
}
