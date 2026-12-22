import { isTimeZone } from '../booking/time';
import { CoreError } from '../errors';
import type { Runtime, SqlDatabase } from '../ports';
import {
  CANON_LIMITS,
  emptyCanon,
  endsAt,
  nextRuleId,
  parseFact,
  parseRule,
  type CanonDoc,
  type Fact,
  type Proposal,
  type RemovedFact,
  type Rule,
} from './doc';
import { assertConsistent, type CanonView } from './checks';

export interface CanonSite {
  doc: CanonDoc;
  proposed: Proposal | null;
  /** Goes up with every change: what the owner looked at, and part of a page's cache tag. */
  rev: number;
  updatedAt: number;
}

export interface CanonChange {
  at: number;
  /** 'agent' means an agent proposed it and the owner confirmed it. */
  actor: 'owner' | 'agent';
  kind: 'fact' | 'rule';
  itemId: string;
  before: Fact | Rule | null;
  after: Fact | Rule | null;
}

export interface EndedFacts {
  siteId: string;
  facts: Fact[];
}

const HISTORY_KEPT = 500;

interface Row {
  doc: string;
  proposed: string | null;
  rev: number;
  updated_at: number;
}

const readProposal = (raw: string | null): Proposal | null =>
  raw ? (JSON.parse(raw) as Proposal) : null;

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export const proposalSize = (p: Proposal) =>
  Object.keys(p.facts).length + Object.keys(p.rules).length + (p.timezone ? 1 : 0);

export function createCanon(
  db: SqlDatabase,
  rt: Runtime,
  mainLang: (siteId: string) => Promise<string> = async () => '',
) {
  async function getCanon(siteId: string): Promise<CanonSite | null> {
    let r: Row | null;
    try {
      r = await db
        .prepare(`SELECT doc, proposed, rev, updated_at FROM canon_sites WHERE site_id = ?`)
        .bind(siteId)
        .first<Row>();
    } catch (e) {
      // A Worker deployed a moment before its migration ran must go on serving pages.
      if (/no such table/i.test(String(e))) return null;
      throw e;
    }
    return r
      ? {
          doc: JSON.parse(r.doc) as CanonDoc,
          proposed: readProposal(r.proposed),
          rev: r.rev,
          updatedAt: r.updated_at,
        }
      : null;
  }

  async function canonHistory(siteId: string, limit = 50): Promise<CanonChange[]> {
    const { results } = await db
      .prepare(`SELECT * FROM canon_history WHERE site_id = ? ORDER BY id DESC LIMIT ?`)
      .bind(siteId, Math.min(Math.max(limit, 1), HISTORY_KEPT))
      .all<{
        at: number;
        actor: CanonChange['actor'];
        kind: CanonChange['kind'];
        item_id: string;
        before: string | null;
        after: string | null;
      }>();
    return results.map((r) => ({
      at: r.at,
      actor: r.actor,
      kind: r.kind,
      itemId: r.item_id,
      before: r.before ? (JSON.parse(r.before) as Fact | Rule) : null,
      after: r.after ? (JSON.parse(r.after) as Fact | Rule) : null,
    }));
  }

  /** What pages and checks need. Null for a site that never used Canon: nothing changes there. */
  async function canonView(siteId: string): Promise<CanonView | null> {
    const site = await getCanon(siteId);
    if (!site) return null;
    const past = new Map<string, Fact[]>();
    for (const h of await canonHistory(siteId, HISTORY_KEPT)) {
      if (h.kind !== 'fact' || !h.before) continue;
      past.set(h.itemId, [...(past.get(h.itemId) ?? []), h.before as Fact]);
    }
    return { doc: site.doc, past, proposed: site.proposed, rev: site.rev, now: rt.now() };
  }

  /** The next moment a fact of this document ends, after `from`. */
  const nextEnd = (doc: CanonDoc, from: number) => {
    const ends = doc.facts
      .map((f) => endsAt(f, doc.timezone))
      .filter((t): t is number => t !== null && t > from);
    return ends.length ? Math.min(...ends) : null;
  };

  /**
   * Writes the document if nobody else did since `rev` was read, together with its history.
   * `rev` 0 means the site has none yet.
   */
  async function write(
    siteId: string,
    rev: number,
    doc: CanonDoc,
    proposed: Proposal | null,
    changes: Omit<CanonChange, 'at'>[] = [],
  ): Promise<void> {
    if (doc.facts.length > CANON_LIMITS.facts)
      throw new CoreError('limit', `At most ${CANON_LIMITS.facts} facts.`);
    if (doc.rules.length > CANON_LIMITS.rules)
      throw new CoreError('limit', `At most ${CANON_LIMITS.rules} rules.`);
    const now = rt.now();
    const lang = await mainLang(siteId);
    if (lang) doc = { ...doc, lang };
    const open = proposed && proposalSize(proposed) ? JSON.stringify(proposed) : null;
    // A date that already passed when it was saved is not news to anybody.
    const next = nextEnd(doc, now);
    const main = rev
      ? db
          .prepare(
            `UPDATE canon_sites SET doc = ?1, proposed = ?2, rev = rev + 1, updated_at = ?3,
               next_end = ?4 WHERE site_id = ?5 AND rev = ?6`,
          )
          .bind(JSON.stringify(doc), open, now, next, siteId, rev)
      : db
          .prepare(
            `INSERT OR IGNORE INTO canon_sites (site_id, doc, proposed, rev, updated_at, next_end, told_until)
             VALUES (?1, ?2, ?3, 1, ?4, ?5, ?4)`,
          )
          .bind(siteId, JSON.stringify(doc), open, now, next);
    const results = await db.batch([
      main,
      ...changes.map((c) =>
        db
          .prepare(
            `INSERT INTO canon_history (site_id, at, actor, kind, item_id, before, after)
             SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7 FROM canon_sites WHERE site_id = ?1 AND rev = ?8`,
          )
          .bind(
            siteId,
            now,
            c.actor,
            c.kind,
            c.itemId,
            c.before ? JSON.stringify(c.before) : null,
            c.after ? JSON.stringify(c.after) : null,
            rev + 1,
          ),
      ),
      // Pages changed without a new version: the abuse scan looks at them again.
      ...(changes.some((c) => c.kind === 'fact')
        ? [
            db
              .prepare(
                `UPDATE commits SET abuse_scanned_at = NULL
                 WHERE id = (SELECT live_commit_id FROM sites WHERE id = ?1)`,
              )
              .bind(siteId),
          ]
        : []),
      db
        .prepare(
          `DELETE FROM canon_history WHERE site_id = ?1 AND id NOT IN
             (SELECT id FROM canon_history WHERE site_id = ?1 ORDER BY id DESC LIMIT ?2)`,
        )
        .bind(siteId, HISTORY_KEPT),
    ]);
    if ((results[0]?.meta?.changes ?? 0) !== 1)
      throw new CoreError('conflict', 'The facts changed just now. Reload and try again.');
  }

  const load = async (siteId: string): Promise<CanonSite> =>
    (await getCanon(siteId)) ?? { doc: emptyCanon(), proposed: null, rev: 0, updatedAt: 0 };

  /** What stays of the removed facts, for the pages that still carry them. */
  async function removedAfter(siteId: string, doc: CanonDoc, next: CanonDoc) {
    const has = new Set(next.facts.map((f) => f.id));
    const gone = doc.facts.filter((f) => !has.has(f.id));
    const kept = (doc.removed ?? []).filter((r) => !has.has(r.fact.id));
    if (!gone.length) return kept;
    const log = await canonHistory(siteId, HISTORY_KEPT);
    const fresh = gone.map((fact): RemovedFact => ({
      fact,
      old: log
        .flatMap((h) => (h.kind === 'fact' && h.itemId === fact.id ? [h.before as Fact] : []))
        .filter((f) => f?.type === fact.type)
        .slice(0, CANON_LIMITS.removedValues),
    }));
    return [...fresh, ...kept].slice(0, CANON_LIMITS.removed);
  }

  /** Puts changes into a document; returns what really changed. */
  async function apply(
    siteId: string,
    doc: CanonDoc,
    changes: Proposal,
    actor: CanonChange['actor'],
  ) {
    const history: Omit<CanonChange, 'at'>[] = [];
    const merge = <T extends Fact | Rule>(
      list: T[],
      wanted: Record<string, T | null>,
      kind: CanonChange['kind'],
    ): T[] => {
      const out = [...list];
      for (const [id, next] of Object.entries(wanted)) {
        const at = out.findIndex((x) => x.id === id);
        const before = at < 0 ? null : out[at]!;
        if (same(before, next)) continue;
        history.push({ actor, kind, itemId: id, before, after: next });
        if (!next) out.splice(at, 1);
        else if (at < 0) out.push(next);
        else out[at] = next;
      }
      return out;
    };
    const next: CanonDoc = {
      ...doc,
      timezone: changes.timezone ?? doc.timezone,
      facts: merge(doc.facts, changes.facts, 'fact'),
      rules: merge(doc.rules, changes.rules, 'rule'),
    };
    assertConsistent(next, changes);
    const removed = await removedAfter(siteId, doc, next);
    if (removed.length) next.removed = removed;
    else delete next.removed;
    return { doc: next, history };
  }

  /**
   * An agent's wish. Nothing takes effect: it waits next to the document until the owner
   * confirms it. A later wish for the same fact or rule replaces the earlier one.
   */
  async function proposeCanon(
    siteId: string,
    input: {
      facts?: unknown[];
      removeFacts?: string[];
      rules?: unknown[];
      removeRules?: string[];
      timezone?: string;
    },
  ): Promise<{ proposal: Proposal; rev: number }> {
    const site = await load(siteId);
    const proposed: Proposal = {
      facts: { ...site.proposed?.facts },
      rules: { ...site.proposed?.rules },
      timezone: site.proposed?.timezone,
    };
    const current = <T extends { id: string }>(list: T[], id: string) =>
      list.find((x) => x.id === id);
    const set = <T extends { id: string }>(
      into: Record<string, T | null>,
      list: T[],
      id: string,
      next: T | null,
    ) => {
      if (same(current(list, id) ?? null, next)) delete into[id];
      else into[id] = next;
    };
    for (const raw of input.facts ?? []) {
      const fact = parseFact(raw);
      const only = { facts: { [fact.id]: fact }, rules: {} };
      assertConsistent({ ...site.doc, facts: [fact] }, only);
      set(proposed.facts, site.doc.facts, fact.id, fact);
    }
    for (const id of input.removeFacts ?? []) set(proposed.facts, site.doc.facts, String(id), null);
    for (const raw of input.rules ?? []) {
      const id = nextRuleId([...site.doc.rules.map((r) => r.id), ...Object.keys(proposed.rules)]);
      const rule = parseRule(raw, id);
      if (
        rule.kind === 'require' &&
        rule.fact &&
        !proposed.facts[rule.fact] &&
        !site.doc.facts.some((f) => f.id === rule.fact)
      )
        throw new CoreError(
          'invalid',
          `${rule.id}: there is no fact "${rule.fact}". Propose it too.`,
        );
      set(proposed.rules, site.doc.rules, rule.id, rule);
    }
    for (const id of input.removeRules ?? []) set(proposed.rules, site.doc.rules, String(id), null);
    if (input.timezone !== undefined) {
      if (!isTimeZone(input.timezone))
        throw new CoreError('invalid', 'Pick a time zone such as Europe/Prague.');
      proposed.timezone = input.timezone === site.doc.timezone ? undefined : input.timezone;
    }
    const count = Object.keys(proposed.facts).length + Object.keys(proposed.rules).length;
    if (count > CANON_LIMITS.facts + CANON_LIMITS.rules)
      throw new CoreError('limit', 'Too much is waiting for the owner already.');
    await write(siteId, site.rev, site.doc, proposed);
    return { proposal: proposed, rev: site.rev + 1 };
  }

  /**
   * The owner's answer. `accept` names what is confirmed ("fact:phone", "rule:r1", "timezone");
   * the rest is dropped. `seen` is the revision that was on screen.
   */
  async function resolveCanonProposal(
    siteId: string,
    accept: string[],
    seen: number,
  ): Promise<number> {
    const site = await load(siteId);
    if (!site.proposed || site.rev !== seen)
      throw new CoreError(
        'conflict',
        'What your agent proposes changed while you were looking. Check it again.',
      );
    const yes = new Set(accept);
    const picked = <T>(kind: string, from: Record<string, T>) =>
      Object.fromEntries(Object.entries(from).filter(([id]) => yes.has(`${kind}:${id}`)));
    const wanted: Proposal = {
      facts: picked('fact', site.proposed.facts),
      rules: picked('rule', site.proposed.rules),
      timezone: yes.has('timezone') ? site.proposed.timezone : undefined,
    };
    const { doc, history } = await apply(siteId, site.doc, wanted, 'agent');
    await write(siteId, site.rev, doc, null, history);
    return history.length;
  }

  /** A change the owner makes themselves: in force at once. */
  async function ownerChange(siteId: string, changes: Proposal): Promise<void> {
    const site = await load(siteId);
    if (changes.timezone !== undefined && !isTimeZone(changes.timezone))
      throw new CoreError('invalid', 'Pick a time zone such as Europe/Prague.');
    const { doc, history } = await apply(siteId, site.doc, changes, 'owner');
    // What the owner just decided is no longer waiting.
    const proposed = site.proposed && {
      facts: Object.fromEntries(
        Object.entries(site.proposed.facts).filter(([id]) => !Object.hasOwn(changes.facts, id)),
      ),
      rules: Object.fromEntries(
        Object.entries(site.proposed.rules).filter(([id]) => !Object.hasOwn(changes.rules, id)),
      ),
      timezone: site.proposed.timezone,
    };
    await write(siteId, site.rev, doc, proposed, history);
  }

  const byId = (facts: Fact[]): Proposal => ({
    facts: Object.fromEntries(facts.map((f) => [f.id, f])),
    rules: {},
  });
  const setFact = async (siteId: string, input: unknown) => {
    const fact = parseFact(input);
    await ownerChange(siteId, byId([fact]));
    return fact;
  };
  /** Several at once: all of them or none. */
  const setFacts = async (siteId: string, inputs: unknown[]) => {
    if (inputs.length) await ownerChange(siteId, byId(inputs.map(parseFact)));
  };
  /** Throws what `setFacts` would refuse, and changes nothing. */
  const checkFacts = async (siteId: string, facts: Fact[]) => {
    await apply(siteId, (await load(siteId)).doc, byId(facts), 'owner');
  };
  const removeFact = (siteId: string, id: string) =>
    ownerChange(siteId, { facts: { [id]: null }, rules: {} });
  const setRule = async (siteId: string, input: unknown) => {
    const site = await load(siteId);
    const rule = parseRule(input, nextRuleId(site.doc.rules.map((r) => r.id)));
    await ownerChange(siteId, { facts: {}, rules: { [rule.id]: rule } });
    return rule;
  };
  const removeRule = (siteId: string, id: string) =>
    ownerChange(siteId, { facts: {}, rules: { [id]: null } });
  const setCanonTimezone = (siteId: string, timezone: string) =>
    ownerChange(siteId, { facts: {}, rules: {}, timezone });

  /** Sites where a fact ended since their owner was last told. */
  async function endedFacts(limit = 20): Promise<EndedFacts[]> {
    const now = rt.now();
    const { results } = await db
      .prepare(
        `SELECT site_id, doc, told_until FROM canon_sites
         WHERE next_end IS NOT NULL AND next_end <= ? ORDER BY next_end LIMIT ?`,
      )
      .bind(now, limit)
      .all<{ site_id: string; doc: string; told_until: number }>();
    return results.map((r) => {
      const doc = JSON.parse(r.doc) as CanonDoc;
      return {
        siteId: r.site_id,
        facts: doc.facts.filter((f) => {
          const end = endsAt(f, doc.timezone);
          return end !== null && end <= now && end > r.told_until;
        }),
      };
    });
  }

  /** Marks the ended facts as told. False when somebody else did it first. */
  async function claimEnded(siteId: string): Promise<boolean> {
    const site = await getCanon(siteId);
    if (!site) return false;
    const now = rt.now();
    const r = await db
      .prepare(
        `UPDATE canon_sites SET told_until = ?1, next_end = ?2
         WHERE site_id = ?3 AND next_end IS NOT NULL AND next_end <= ?1`,
      )
      .bind(now, nextEnd(site.doc, now), siteId)
      .run();
    return (r.meta?.changes ?? 0) === 1;
  }

  return {
    getCanon,
    canonView,
    canonHistory,
    proposeCanon,
    resolveCanonProposal,
    setFact,
    setFacts,
    checkFacts,
    removeFact,
    setRule,
    removeRule,
    setCanonTimezone,
    endedFacts,
    claimEnded,
  };
}

export type Canon = ReturnType<typeof createCanon>;
