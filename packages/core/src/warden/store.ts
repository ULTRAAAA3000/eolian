/**
 * What the owner told Warden about a site. Only the owner writes here: an agent that could answer
 * or unblock would be marking its own work.
 */
import { CoreError } from '../errors';
import type { Runtime, SqlDatabase } from '../ports';
import { RULES } from './rules';
import {
  MARKETS,
  SELLS,
  type Answer,
  type AnswerValue,
  type Market,
  type Passport,
  type Sells,
} from './types';

export interface WardenSite {
  /** Warden runs with the publish checks. */
  enabled: boolean;
  passport: Passport | null;
  answers: Record<string, Answer>;
  blockers: string[];
  /** "violated:ask:ok" of the last look, so the journal only notes a change. */
  lastSummary: string;
}

export interface JournalEntry {
  at: number;
  text: string;
}

const JOURNAL_KEPT = 300;
const EMPTY: WardenSite = {
  enabled: false,
  passport: null,
  answers: {},
  blockers: [],
  lastSummary: '',
};

const unique = <T>(list: T[]) => [...new Set(list)];

/** Reads a passport out of untrusted input (a dashboard form). */
export function parsePassport(input: Record<string, unknown>): Passport {
  const list = (v: unknown) => (Array.isArray(v) ? v.map(String) : []);
  const base = String(input.base ?? '')
    .trim()
    .toUpperCase();
  if (base && !/^[A-Z]{2}$/.test(base))
    throw new CoreError('invalid', 'Country is a two-letter code, like CZ or US.');
  const markets = unique(list(input.markets)).filter((m): m is Market =>
    (MARKETS as readonly string[]).includes(m),
  );
  if (!markets.length) throw new CoreError('invalid', 'Say where your customers are.');
  return {
    base: { UK: 'GB', EL: 'GR' }[base] ?? base,
    markets,
    sells: unique(list(input.sells)).filter((s): s is Sells =>
      (SELLS as readonly string[]).includes(s),
    ),
    consumers: !!input.consumers,
    online: !!input.online,
    kids: !!input.kids,
    small: !!input.small,
  };
}

interface Row {
  enabled: number;
  passport: string | null;
  answers: string;
  blockers: string;
  last_summary: string;
}

const known = (ruleId: string) => {
  const rule = RULES.find((r) => r.id === ruleId);
  if (!rule) throw new CoreError('invalid', 'No such item.');
  return rule;
};

export function createWarden(db: SqlDatabase, rt: Runtime) {
  async function getWarden(siteId: string): Promise<WardenSite> {
    let r: Row | null;
    try {
      r = await db
        .prepare(
          `SELECT enabled, passport, answers, blockers, last_summary FROM warden_sites WHERE site_id = ?`,
        )
        .bind(siteId)
        .first<Row>();
    } catch (e) {
      // A Worker deployed a moment before its migration ran must go on publishing.
      if (/no such table/i.test(String(e))) return EMPTY;
      throw e;
    }
    return r
      ? {
          enabled: !!r.enabled,
          passport: r.passport ? (JSON.parse(r.passport) as Passport) : null,
          answers: JSON.parse(r.answers) as Record<string, Answer>,
          blockers: JSON.parse(r.blockers) as string[],
          lastSummary: r.last_summary,
        }
      : EMPTY;
  }

  /** One column of the row is written at a time, so two tabs do not undo each other. */
  async function put(
    siteId: string,
    column: 'enabled' | 'passport' | 'answers' | 'blockers' | 'last_summary',
    value: string | number,
  ) {
    await db
      .prepare(
        `INSERT INTO warden_sites (site_id, ${column}, updated_at) VALUES (?1, ?2, ?3)
         ON CONFLICT (site_id) DO UPDATE SET ${column} = ?2, updated_at = ?3`,
      )
      .bind(siteId, value, rt.now())
      .run();
  }

  async function log(siteId: string, text: string) {
    await db.batch([
      db
        .prepare(`INSERT INTO warden_journal (site_id, at, text) VALUES (?, ?, ?)`)
        .bind(siteId, rt.now(), text.slice(0, 300)),
      db
        .prepare(
          `DELETE FROM warden_journal WHERE site_id = ?1 AND id NOT IN
             (SELECT id FROM warden_journal WHERE site_id = ?1 ORDER BY id DESC LIMIT ?2)`,
        )
        .bind(siteId, JOURNAL_KEPT),
    ]);
  }

  return {
    getWarden,
    wardenLog: log,
    async wardenJournal(siteId: string, limit = 50): Promise<JournalEntry[]> {
      const { results } = await db
        .prepare(`SELECT at, text FROM warden_journal WHERE site_id = ? ORDER BY id DESC LIMIT ?`)
        .bind(siteId, limit)
        .all<JournalEntry>();
      return results;
    },
    async setWardenEnabled(siteId: string, enabled: boolean) {
      if ((await getWarden(siteId)).enabled === enabled) return;
      await put(siteId, 'enabled', enabled ? 1 : 0);
      await log(siteId, enabled ? 'Warden switched on.' : 'Warden switched off.');
    },
    async setWardenPassport(siteId: string, passport: Passport) {
      await put(siteId, 'passport', JSON.stringify(passport));
      await log(siteId, `Business details saved. Customers: ${passport.markets.join(', ')}.`);
    },
    /** `evidence` is what the owner saw; the answer stops counting when it changes. */
    async answerWarden(siteId: string, ruleId: string, value: AnswerValue | '', evidence: string) {
      const rule = known(ruleId);
      const { answers } = await getWarden(siteId);
      if (value === '') delete answers[ruleId];
      else {
        if (!['yes', 'no', 'na'].includes(value))
          throw new CoreError('invalid', 'Answer yes, no or does not apply.');
        answers[ruleId] = { value, rev: rule.rev, evidence: evidence.slice(0, 20), at: rt.now() };
      }
      await put(siteId, 'answers', JSON.stringify(answers));
      const words = { yes: 'yes', no: 'no', na: 'does not apply', '': 'answer removed' };
      await log(siteId, `"${rule.title}": ${words[value]}.`);
    },
    async setWardenBlock(siteId: string, ruleId: string, block: boolean) {
      const rule = known(ruleId);
      const { blockers } = await getWarden(siteId);
      const next = block ? unique([...blockers, ruleId]) : blockers.filter((b) => b !== ruleId);
      await put(siteId, 'blockers', JSON.stringify(next));
      await log(
        siteId,
        block
          ? `"${rule.title}" now blocks publishing.`
          : `"${rule.title}" no longer blocks publishing.`,
      );
    },
    /** Notes a look at the site when its result differs from the last one. */
    async noteWardenCheck(
      siteId: string,
      counts: { violated: number; ask: number; ok: number },
      total: number,
    ) {
      const summary = `${counts.violated}:${counts.ask}:${counts.ok}`;
      if ((await getWarden(siteId)).lastSummary === summary) return;
      await put(siteId, 'last_summary', summary);
      await log(
        siteId,
        `Checked ${total} points: ${counts.violated} to fix, ${counts.ask} need your answer, ${counts.ok} OK.`,
      );
    },
  };
}
