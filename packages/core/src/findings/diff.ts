import { fingerprintsMatch } from './fingerprint.js';
import type { DiffableFinding, FindingsReport } from './report.js';

const RANK = { LOW: 0, MEDIUM: 1, HIGH: 2 } as const;

export interface FindingChange {
  before: DiffableFinding;
  after: DiffableFinding;
}

export interface CompletionChange {
  baseline: number;
  current: number;
  /** current minus baseline, in the range -1..1. */
  delta: number;
}

export interface FindingsDiff {
  /** Findings in the current run that the baseline did not have. */
  added: DiffableFinding[];
  /** Findings in the baseline that are gone from the current run. */
  resolved: DiffableFinding[];
  /** Findings present in both whose severity went up. */
  worse: FindingChange[];
  /** Findings present in both whose severity went down. */
  improved: FindingChange[];
  /** Findings present in both with the same severity. */
  unchanged: FindingChange[];
  completion: CompletionChange;
  /** New findings, and escalations, that are HIGH. */
  newHigh: DiffableFinding[];
  /** True when something got worse: a new HIGH finding or a lower completion rate. */
  regression: boolean;
}

export interface DiffOptions {
  /** How far the completion rate may fall before it counts as worse. Defaults to 0. */
  completionTolerance?: number;
}

function rate(report: FindingsReport): number {
  return report.sessions.total === 0 ? 0 : report.sessions.completed / report.sessions.total;
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/** Pair findings of two runs: by id first, then by matching fingerprint. Each finding pairs at most once. */
function pairUp(baseline: readonly DiffableFinding[], current: readonly DiffableFinding[]): { pairs: FindingChange[]; added: DiffableFinding[]; resolved: DiffableFinding[] } {
  const free = new Set(baseline);
  const pairs: FindingChange[] = [];
  const added: DiffableFinding[] = [];
  const claim = (after: DiffableFinding, match: (b: DiffableFinding) => boolean): boolean => {
    const before = [...free].find(match);
    if (!before) return false;
    free.delete(before);
    pairs.push({ before, after });
    return true;
  };
  const rest = current.filter((after) => !claim(after, (b) => b.id === after.id));
  for (const after of rest) {
    if (!claim(after, (b) => fingerprintsMatch(b.fingerprint, after.fingerprint))) added.push(after);
  }
  return { pairs, added, resolved: [...free] };
}

/**
 * Compare two runs. Severity decides worse or better; score changes within a severity are reported
 * as unchanged so that a wobble in session counts does not fail a check.
 */
export function diffFindings(baseline: FindingsReport, current: FindingsReport, options: DiffOptions = {}): FindingsDiff {
  const { pairs, added, resolved } = pairUp(baseline.findings, current.findings);
  const worse = pairs.filter((p) => RANK[p.after.severity] > RANK[p.before.severity]);
  const improved = pairs.filter((p) => RANK[p.after.severity] < RANK[p.before.severity]);
  const unchanged = pairs.filter((p) => p.after.severity === p.before.severity);
  const baselineRate = rate(baseline);
  const currentRate = rate(current);
  const completion = { baseline: round(baselineRate), current: round(currentRate), delta: round(currentRate - baselineRate) };
  const newHigh = [...added.filter((f) => f.severity === 'HIGH'), ...worse.filter((p) => p.after.severity === 'HIGH').map((p) => p.after)];
  const tolerance = options.completionTolerance ?? 0;
  const completionDropped = baseline.sessions.total > 0 && current.sessions.total > 0 && completion.delta < -tolerance;
  return {
    added,
    resolved,
    worse,
    improved,
    unchanged,
    completion,
    newHigh,
    regression: newHigh.length > 0 || completionDropped,
  };
}

const pct = (n: number): string => `${String(Math.round(n * 100))}%`;

/** A plain-text summary, one finding per line, worst first. */
export function formatDiff(diff: FindingsDiff): string[] {
  const lines: string[] = [];
  const sign = diff.completion.delta > 0 ? '+' : '';
  lines.push(`Completion ${pct(diff.completion.baseline)} -> ${pct(diff.completion.current)} (${sign}${String(Math.round(diff.completion.delta * 100))} pts)`);
  const section = (title: string, rows: string[]): void => {
    if (rows.length === 0) return;
    lines.push(`${title} (${String(rows.length)})`);
    for (const row of rows) lines.push(`  ${row}`);
  };
  const byScore = (a: DiffableFinding, b: DiffableFinding): number => b.score - a.score || a.id.localeCompare(b.id);
  section('New findings', [...diff.added].sort(byScore).map((f) => `${f.severity.padEnd(6)} ${f.title}`));
  section('Worse', diff.worse.map((c) => `${c.before.severity} -> ${c.after.severity}  ${c.after.title}`));
  section('Resolved', [...diff.resolved].sort(byScore).map((f) => `${f.severity.padEnd(6)} ${f.title}`));
  section('Improved', diff.improved.map((c) => `${c.before.severity} -> ${c.after.severity}  ${c.after.title}`));
  const reasons: string[] = [];
  if (diff.newHigh.length > 0) reasons.push(`${String(diff.newHigh.length)} new HIGH finding(s)`);
  if (diff.completion.delta < 0 && diff.regression && diff.newHigh.length === 0) reasons.push('completion rate fell');
  lines.push(diff.regression ? `Regression: ${reasons.join(', ') || 'completion rate fell'}` : 'No regression');
  return lines;
}
