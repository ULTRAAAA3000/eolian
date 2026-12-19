import type { Finding, FindingStatus } from '@eolian/doctor';
import type { PublicReport } from './service';

const ORDER: Record<FindingStatus, number> = { failed: 0, warning: 1, skipped: 2, passed: 3 };

export const GRADE_LABEL: Record<PublicReport['grade'], string> = {
  healthy: 'Healthy',
  needs_attention: 'Needs attention',
  broken: 'Broken',
  unknown: 'Could not check',
};

/** Findings that need action, most severe first. */
export function actionable(report: PublicReport): Finding[] {
  return report.findings
    .filter((f) => (f.status === 'failed' || f.status === 'warning') && f.fix)
    .sort((a, b) => ORDER[a.status] - ORDER[b.status]);
}

/** Short Markdown summary used as the human-readable half of MCP tool results. */
export function summarize(report: PublicReport): string {
  const s = report.summary;
  if (report.grade === 'unknown') {
    return `Site Doctor could not check ${report.domain}: ${report.notice ?? 'the scan could not be completed'}. This is not a verdict on the site; try again in a minute.`;
  }
  const lines = [
    `Site Doctor report for ${report.domain}`,
    `Score: ${report.score}/100 (${GRADE_LABEL[report.grade]}) — ${s.passed} passed, ${s.warning} warnings, ${s.failed} failed${s.skipped ? `, ${s.skipped} skipped` : ''}`,
    '',
  ];
  for (const f of [...report.findings].sort((a, b) => ORDER[a.status] - ORDER[b.status])) {
    lines.push(`- [${f.status.toUpperCase()}] ${f.ruleId} ${f.title}: ${f.message}`);
  }
  return lines.join('\n');
}

/** Ordered, copy-pasteable fix plan (Markdown). */
export function fixPlan(report: PublicReport): string {
  if (report.grade === 'unknown') return summarize(report);
  const items = actionable(report);
  if (!items.length) {
    return `No fixes needed for ${report.domain}: score ${report.score}/100, nothing failed or needs a warning fix.`;
  }
  const out = [`Fix plan for ${report.domain} (score ${report.score}/100). Do these in order:`, ''];
  items.forEach((f, i) => {
    out.push(`## ${i + 1}. ${f.title} [${f.status}]`, f.message, '');
    f.fix!.steps.forEach((step, n) => out.push(`${n + 1}. ${step}`));
    out.push('');
  });
  out.push(
    'After each change, re-run doctor_recheck for this domain. DNS changes can take minutes to hours to propagate.',
  );
  return out.join('\n');
}

/**
 * One prompt an AI agent can follow end to end. Used by the "Copy prompt" button, so the
 * wording must work standalone (the agent has no other context).
 */
export function agentPrompt(report: PublicReport): string {
  if (report.grade === 'unknown') return summarize(report);
  const items = actionable(report);
  const lines = [
    `You are helping me fix configuration problems found by Eolian Site Doctor for the domain ${report.domain} (score ${report.score}/100).`,
    '',
  ];
  if (!items.length) {
    lines.push('No problems need fixing. Just confirm there is nothing left to do.');
    return lines.join('\n');
  }
  lines.push('Problems, most severe first:', '');
  items.forEach((f, i) => {
    lines.push(`${i + 1}. ${f.title} (${f.status}): ${f.message}`);
    f.fix!.steps.forEach((step, n) => lines.push(`   ${String.fromCharCode(97 + n)}. ${step}`));
    lines.push('');
  });
  lines.push(
    'Rules: change only what is needed. Show me the exact records or settings before applying them. After each change verify it (DNS-over-HTTPS or dig for DNS, curl -I for HTTP). DNS changes can take time to propagate.',
    `When done, re-check with the Site Doctor MCP tool doctor_recheck (domain: ${report.domain}) or at https://eolian.app/doctor.`,
  );
  return lines.join('\n');
}

/** What a re-check changed compared with the previous report. */
export function diffReports(prev: PublicReport, next: PublicReport) {
  const before = new Map(prev.findings.map((f) => [f.ruleId, f.status]));
  const fixed: string[] = [];
  const regressed: string[] = [];
  for (const f of next.findings) {
    const old = before.get(f.ruleId);
    if (!old) continue;
    const wasBad = old === 'failed' || old === 'warning';
    const isBad = f.status === 'failed' || f.status === 'warning';
    if (wasBad && !isBad) fixed.push(f.ruleId);
    else if (!wasBad && isBad) regressed.push(f.ruleId);
  }
  return { scoreBefore: prev.score, scoreAfter: next.score, fixed, regressed };
}
