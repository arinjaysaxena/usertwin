import type { DiffableFinding, FindingsDiff } from '@usertwin/core';
import type { ReplaySummary } from './replay.js';
import type { RunReportInput } from './junit.js';
import type { CompareSummary, SideResult } from './compare.js';

interface SummaryCounts {
  sessions: number;
  completed: number;
}

/** Table cells cannot hold pipes or line breaks, and inline HTML would be rendered. */
function cell(text: string): string {
  return text.replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/[\r\n]+/g, ' ').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * The findings as a Markdown section, written for a GitHub Actions job summary
 * (append it to the file named by `$GITHUB_STEP_SUMMARY`): headline counts, then one table row per finding.
 */
export function findingsToMarkdown(findings: readonly DiffableFinding[], counts: SummaryCounts): string {
  const lines = [
    '## usertwin findings',
    '',
    `${String(counts.completed)} of ${String(counts.sessions)} sessions completed · ${String(findings.length)} finding${findings.length === 1 ? '' : 's'}`,
    '',
  ];
  if (findings.length === 0) {
    lines.push('No findings.', '');
    return lines.join('\n');
  }
  lines.push('| Severity | Finding | Element | Sessions | Personas | Signals |', '| --- | --- | --- | --- | --- | --- |');
  for (const f of findings) {
    const element = `${f.fingerprint.role} "${f.fingerprint.name}" on ${f.fingerprint.urlPattern}`;
    lines.push(
      `| ${f.severity} | ${cell(f.title)} | ${cell(element)} | ${String(f.sessionsAffected)} of ${String(f.sessionsTotal)} | ${cell(f.personas.join(', '))} | ${cell(f.signalKinds.join(', '))} |`,
    );
  }
  lines.push('');
  return lines.join('\n');
}

const pct = (rate: number): string => `${String(Math.round(rate * 100))}%`;

/**
 * The difference between two findings files as a Markdown section for a GitHub Actions job summary:
 * the verdict, the completion change, then a table row per new, worse, resolved and improved finding.
 */
export function diffToMarkdown(diff: FindingsDiff): string {
  const points = Math.round(diff.completion.delta * 100);
  const lines = [
    '## usertwin diff',
    '',
    diff.regression ? '**Regression**' : '**No regression**',
    '',
    `Completion ${pct(diff.completion.baseline)} → ${pct(diff.completion.current)} (${points > 0 ? '+' : ''}${String(points)} pts)`,
    '',
  ];
  const byScore = (a: DiffableFinding, b: DiffableFinding): number => b.score - a.score || a.id.localeCompare(b.id);
  const rows: string[] = [];
  for (const f of [...diff.added].sort(byScore)) rows.push(`| New | ${f.severity} | ${cell(f.title)} |`);
  for (const c of diff.worse) rows.push(`| Worse | ${c.before.severity} → ${c.after.severity} | ${cell(c.after.title)} |`);
  for (const f of [...diff.resolved].sort(byScore)) rows.push(`| Resolved | ${f.severity} | ${cell(f.title)} |`);
  for (const c of diff.improved) rows.push(`| Improved | ${c.before.severity} → ${c.after.severity} | ${cell(c.after.title)} |`);
  if (rows.length === 0) {
    lines.push(`No findings changed (${String(diff.unchanged.length)} unchanged).`, '');
    return lines.join('\n');
  }
  lines.push('| Change | Severity | Finding |', '| --- | --- | --- |', ...rows, '');
  if (diff.unchanged.length > 0) lines.push(`${String(diff.unchanged.length)} finding${diff.unchanged.length === 1 ? '' : 's'} unchanged.`, '');
  return lines.join('\n');
}

/**
 * A replay as a Markdown section for a GitHub Actions job summary: reproduced or diverged,
 * the step counts, and for a divergence the step and the reason.
 */
export function replayToMarkdown(summary: Pick<ReplaySummary, 'source' | 'baseUrl' | 'reproduced' | 'steps' | 'matched' | 'divergedAt' | 'reason'>): string {
  const lines = ['## usertwin replay', ''];
  const where = summary.baseUrl ? ` against \`${cell(summary.baseUrl)}\`` : '';
  if (summary.reproduced) {
    lines.push(`**Reproduced** ${String(summary.steps)} of ${String(summary.steps)} steps${where} without a model.`, '');
  } else {
    lines.push(
      `**Diverged** at step ${String(summary.divergedAt ?? 0)} after ${String(summary.matched)} of ${String(summary.steps)} matching steps${where}.`,
      '',
      `Reason: ${cell(summary.reason ?? 'unknown reason')}`,
      '',
    );
  }
  lines.push(`Recording: \`${cell(summary.source)}\``, '');
  return lines.join('\n');
}

const STATUS_LABEL: Record<string, string> = { done: 'Completed', gave_up: 'Gave up', budget: 'Out of steps', agent_error: 'Agent error' };

/**
 * A run as a Markdown section for a GitHub Actions job summary: the headline counts, one table row per session with its
 * outcome and friction signals, and a note when the run was cut short.
 */
export function runToMarkdown(summary: RunReportInput): string {
  const { sessions } = summary;
  const completed = sessions.filter((s) => s.status === 'done').length;
  const lines = ['## usertwin run', '', `${String(completed)} of ${String(sessions.length)} sessions completed on \`${cell(summary.url)}\``, ''];
  if (sessions.length > 0) {
    lines.push('| Persona | Task | Result | Steps | Signals | Reason |', '| --- | --- | --- | --- | --- | --- |');
    for (const s of sessions) {
      const signals = Object.entries(s.signals)
        .map(([kind, n]) => `${kind} x${String(n)}`)
        .join(', ');
      lines.push(`| ${cell(s.persona)} | ${cell(s.task)} | ${STATUS_LABEL[s.status] ?? s.status} | ${String(s.steps)} | ${cell(signals)} | ${cell(s.endReason ?? '')} |`);
    }
    lines.push('');
  }
  if (summary.skippedForBudget > 0) lines.push(`${String(summary.skippedForBudget)} session${summary.skippedForBudget === 1 ? '' : 's'} skipped by \`--max-tokens\`.`, '');
  if (summary.skippedTasks > 0) lines.push(`${String(summary.skippedTasks)} journey task${summary.skippedTasks === 1 ? '' : 's'} not run after an earlier task was not completed or \`--max-tokens\` was reached.`, '');
  return lines.join('\n');
}

/**
 * An A/B comparison as a Markdown section for a GitHub Actions job summary: the verdict, one row per design with
 * completion, steps and findings, the friction signals of both, and a table row per finding that differs.
 */
export function compareToMarkdown(summary: Pick<CompareSummary, 'a' | 'b' | 'leader' | 'reason' | 'tasks' | 'onlyA' | 'onlyB' | 'worseOnA' | 'worseOnB' | 'sharedSame'>): string {
  const { a, b } = summary;
  const lines = ['## usertwin compare', '', summary.leader === 'tie' ? `**Tie**: ${cell(summary.reason)}` : `**${summary.leader} is better**: ${cell(summary.reason)}`, ''];
  const row = (r: SideResult): string => `| ${r.side} | \`${cell(r.url)}\` | ${String(r.completed)} of ${String(r.sessions)} (${pct(r.completionRate)}) | ${String(r.medianSteps)} | ${String(r.findings.HIGH)} | ${String(r.findings.MEDIUM)} | ${String(r.findings.LOW)} |`;
  lines.push('| Design | URL | Completed | Median steps | HIGH | MEDIUM | LOW |', '| --- | --- | --- | --- | --- | --- | --- |', row(a), row(b), '');
  const kinds = [...new Set([...Object.keys(a.signals), ...Object.keys(b.signals)])].sort();
  if (kinds.length > 0) {
    lines.push('| Friction signal | A | B |', '| --- | --- | --- |');
    for (const kind of kinds) lines.push(`| ${cell(kind)} | ${String(a.signals[kind] ?? 0)} | ${String(b.signals[kind] ?? 0)} |`);
    lines.push('');
  }
  const byScore = (x: DiffableFinding, y: DiffableFinding): number => y.score - x.score || x.id.localeCompare(y.id);
  const rows: string[] = [];
  for (const f of [...summary.onlyA].sort(byScore)) rows.push(`| Only on A | ${f.severity} | ${cell(f.title)} |`);
  for (const f of [...summary.onlyB].sort(byScore)) rows.push(`| Only on B | ${f.severity} | ${cell(f.title)} |`);
  for (const p of summary.worseOnA) rows.push(`| Worse on A | ${p.a.severity} on A, ${p.b.severity} on B | ${cell(p.a.title)} |`);
  for (const p of summary.worseOnB) rows.push(`| Worse on B | ${p.a.severity} on A, ${p.b.severity} on B | ${cell(p.b.title)} |`);
  if (rows.length === 0) {
    lines.push(`No findings differ (${String(summary.sharedSame.length)} on both designs).`, '');
    return lines.join('\n');
  }
  lines.push('| Where | Severity | Finding |', '| --- | --- | --- |', ...rows, '');
  if (summary.sharedSame.length > 0) lines.push(`${String(summary.sharedSame.length)} finding${summary.sharedSame.length === 1 ? '' : 's'} on both designs at the same severity.`, '');
  return lines.join('\n');
}
