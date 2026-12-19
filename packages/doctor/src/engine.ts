import { defaultRules } from './rules';
import type { Finding, FindingStatus, Observation, Report, Rule } from './types';

/** Share of a rule's weight earned per status. Skipped rules are excluded entirely. */
const CREDIT: Record<Exclude<FindingStatus, 'skipped'>, number> = {
  passed: 1,
  warning: 0.5,
  failed: 0,
};

/** A failed critical rule means the site is effectively down; the score cannot look healthy. */
export const CRITICAL_SCORE_CAP = 40;
export const HEALTHY_THRESHOLD = 85;
export const BROKEN_THRESHOLD = 50;

export function runRules(obs: Observation, rules: Rule[] = defaultRules): Finding[] {
  return rules.map((rule): Finding => {
    try {
      const r = rule.evaluate(obs);
      return { ruleId: rule.id, title: rule.title, ...r };
    } catch (err) {
      // A buggy rule must never take down the whole report.
      return {
        ruleId: rule.id,
        title: rule.title,
        status: 'skipped',
        message: 'This check could not be completed.',
        evidence: { internalError: err instanceof Error ? err.message : String(err) },
      };
    }
  });
}

export function computeScore(findings: Finding[], rules: Rule[] = defaultRules): number {
  const byId = new Map(rules.map((r) => [r.id, r]));
  let earned = 0;
  let total = 0;
  let criticalFailed = false;
  for (const f of findings) {
    const rule = byId.get(f.ruleId);
    if (!rule || f.status === 'skipped') continue;
    total += rule.weight;
    earned += rule.weight * CREDIT[f.status];
    if (rule.critical && f.status === 'failed') criticalFailed = true;
  }
  if (total === 0) return 0;
  const raw = Math.round((earned / total) * 100);
  return criticalFailed ? Math.min(raw, CRITICAL_SCORE_CAP) : raw;
}

/**
 * The scan is inconclusive when we could not talk to any DNS resolver (every HTTP probe
 * depends on it too) or when no rule could be evaluated. Reporting a score then would
 * present "we could not look" as "your site is broken".
 */
export function inconclusiveReason(obs: Observation, findings: Finding[]): string | undefined {
  const dnsDown = Object.values(obs.dns.apex).every((r) => !r.ok);
  if (dnsDown) return 'Our DNS lookups failed, so the domain could not be examined.';
  if (findings.every((f) => f.status === 'skipped'))
    return 'None of the checks could be completed.';
  return undefined;
}

export function buildReport(obs: Observation, rules: Rule[] = defaultRules): Report {
  let findings = runRules(obs, rules);
  const unknown = inconclusiveReason(obs, findings);
  if (unknown) {
    findings = findings.map(({ ruleId, title }) => ({
      ruleId,
      title,
      status: 'skipped' as const,
      message: 'Not checked: the scan could not be completed. Please try again.',
    }));
  }
  const score = computeScore(findings, rules);
  const summary: Report['summary'] = { passed: 0, warning: 0, failed: 0, skipped: 0 };
  for (const f of findings) summary[f.status]++;
  const grade: Report['grade'] = unknown
    ? 'unknown'
    : summary.failed > 0 && score < BROKEN_THRESHOLD
      ? 'broken'
      : score >= HEALTHY_THRESHOLD && summary.failed === 0
        ? 'healthy'
        : 'needs_attention';
  return {
    schemaVersion: 1,
    domain: obs.domain,
    generatedAt: obs.observedAt,
    score,
    grade,
    summary,
    findings,
    ...(unknown ? { notice: unknown } : {}),
    observation: obs,
  };
}
