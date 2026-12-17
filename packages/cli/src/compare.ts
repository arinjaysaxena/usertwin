import { appendFile, mkdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { buildFindingsReport, diffFindings, loadSessions, type DiffableFinding, type Env } from '@usertwin/core';
import type { CompareArgs, RunArgs } from './args.js';
import { writeReport } from './report.js';
import { runSessions, type RunDeps, type RunSummary } from './run.js';
import { compareToJunit } from './junit.js';
import { compareToMarkdown } from './summary.js';

export type Side = 'A' | 'B';

export interface SideResult {
  side: Side;
  url: string;
  sessionsDir: string;
  findingsFile: string;
  run: RunSummary;
  sessions: number;
  completed: number;
  /** Completed sessions as a share of the sessions that ran, 0..1; 0 when none ran. */
  completionRate: number;
  medianSteps: number;
  /** Friction signals summed over every session, by kind. */
  signals: Record<string, number>;
  findings: { HIGH: number; MEDIUM: number; LOW: number };
}

export interface FindingPair {
  a: DiffableFinding;
  b: DiffableFinding;
}

export interface CompareSummary {
  dryRun: boolean;
  tasks: string[];
  a: SideResult;
  b: SideResult;
  /** Findings only design A has. */
  onlyA: DiffableFinding[];
  /** Findings only design B has. */
  onlyB: DiffableFinding[];
  /** The same element and problem on both designs, with a higher severity on A. */
  worseOnA: FindingPair[];
  /** The same element and problem on both designs, with a higher severity on B. */
  worseOnB: FindingPair[];
  sharedSame: FindingPair[];
  /** B's completion rate minus A's, -1..1. */
  completionDelta: number;
  /** Who did better: completion rate first, then the severity-weighted findings count; `tie` when level. */
  leader: Side | 'tie';
  /** The leader's reason in one sentence. */
  reason: string;
  /** Where compare.json was written; undefined for a dry run. */
  file: string | undefined;
  /** True when `--fail-if-worse` was given and design A, the baseline, did better than design B. */
  gateFailed: boolean;
  /** Whether `--fail-if-worse` was given. */
  failIfWorse: boolean;
  /** Where the JUnit report was written; null when none was asked for. */
  junit: string | null;
  /** The job-summary file the Markdown comparison was appended to; null when none was asked for. */
  summaryFile: string | null;
  /** Process exit code: 0 every session on both sides completed, 1 otherwise or when the gate failed. */
  exitCode: 0 | 1;
}

const WEIGHT = { HIGH: 3, MEDIUM: 2, LOW: 1 } as const;
const weighted = (f: SideResult['findings']): number => f.HIGH * WEIGHT.HIGH + f.MEDIUM * WEIGHT.MEDIUM + f.LOW * WEIGHT.LOW;

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((x, y) => x - y);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? (sorted[mid] ?? 0) : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
}

function runArgsFor(args: CompareArgs, side: Side): RunArgs {
  const { urlA, urlB, ...rest } = args;
  return { ...rest, junit: undefined, summary: undefined, url: side === 'A' ? urlA : urlB, out: join(resolve(args.out), side.toLowerCase(), 'sessions') };
}

async function runSide(args: CompareArgs, side: Side, env: Env, deps: RunDeps): Promise<{ run: RunSummary; dir: string }> {
  const sideArgs = runArgsFor(args, side);
  const progress = deps.onProgress;
  const prefixed: RunDeps = {
    ...deps,
    ...(progress
      ? {
          onProgress: (line: string) => {
            progress(`[${side}] ${line}`);
          },
        }
      : {}),
  };
  const run = await runSessions(sideArgs, env, prefixed);
  return { run, dir: sideArgs.out };
}

async function summariseSide(side: Side, url: string, outDir: string, run: RunSummary, dir: string): Promise<{ result: SideResult; findings: ReturnType<typeof buildFindingsReport> }> {
  const sessions = run.dryRun ? [] : await loadSessions(dir);
  const findings = buildFindingsReport(sessions);
  const signals: Record<string, number> = {};
  for (const s of run.sessions) for (const [kind, n] of Object.entries(s.signals)) signals[kind] = (signals[kind] ?? 0) + n;
  const count = (severity: 'HIGH' | 'MEDIUM' | 'LOW'): number => findings.findings.filter((f) => f.severity === severity).length;
  return {
    findings,
    result: {
      side,
      url,
      sessionsDir: dir,
      findingsFile: join(outDir, side.toLowerCase(), 'findings.json'),
      run,
      sessions: run.sessions.length,
      completed: run.completed,
      completionRate: run.sessions.length === 0 ? 0 : run.completed / run.sessions.length,
      medianSteps: median(run.sessions.map((s) => s.steps)),
      signals,
      findings: { HIGH: count('HIGH'), MEDIUM: count('MEDIUM'), LOW: count('LOW') },
    },
  };
}

/** Pick the better design. Completion decides; equal completion falls back to the weighted findings. */
export function decideLeader(a: SideResult, b: SideResult): { leader: Side | 'tie'; reason: string } {
  const pct = (n: number): string => `${String(Math.round(n * 100))}%`;
  if (a.sessions === 0 || b.sessions === 0) return { leader: 'tie', reason: 'no sessions ran on one side, so there is nothing to compare' };
  const delta = Math.round((b.completionRate - a.completionRate) * 1000) / 1000;
  if (delta !== 0) {
    const [winner, w, l] = delta > 0 ? (['B', b, a] as const) : (['A', a, b] as const);
    return { leader: winner, reason: `${winner} completed ${pct(w.completionRate)} of sessions against ${pct(l.completionRate)}` };
  }
  const wa = weighted(a.findings);
  const wb = weighted(b.findings);
  if (wa === wb) return { leader: 'tie', reason: `both completed ${pct(a.completionRate)} of sessions and have findings of equal weight` };
  const [winner, w, l] = wb < wa ? (['B', wb, wa] as const) : (['A', wa, wb] as const);
  return { leader: winner, reason: `completion is level at ${pct(a.completionRate)}, but ${winner} has lighter findings (weight ${String(w)} against ${String(l)})` };
}

/**
 * Run the same personas and tasks against two URLs, then set the two result sets side by side.
 * Findings are paired by element fingerprint, which does not include the host, so the same page
 * path on both designs lines up.
 */
export async function compareDesigns(args: CompareArgs, env: Env, deps: RunDeps = {}): Promise<CompareSummary> {
  const out = resolve(args.out);
  const first = await runSide(args, 'A', env, deps);
  const second = await runSide(args, 'B', env, deps);
  const [sa, sb] = await Promise.all([summariseSide('A', args.urlA, out, first.run, first.dir), summariseSide('B', args.urlB, out, second.run, second.dir)]);
  const dryRun = first.run.dryRun;
  const diff = diffFindings(sa.findings, sb.findings);
  const worseOnB = diff.worse.map((c) => ({ a: c.before, b: c.after }));
  const worseOnA = diff.improved.map((c) => ({ a: c.before, b: c.after }));
  const sharedSame = diff.unchanged.map((c) => ({ a: c.before, b: c.after }));
  const { leader, reason } = decideLeader(sa.result, sb.result);
  const summary: CompareSummary = {
    dryRun,
    tasks: args.tasks,
    a: sa.result,
    b: sb.result,
    onlyA: diff.resolved,
    onlyB: diff.added,
    worseOnA,
    worseOnB,
    sharedSame,
    completionDelta: diff.completion.delta,
    leader,
    reason,
    file: undefined,
    gateFailed: !dryRun && args.failIfWorse && leader === 'A',
    failIfWorse: args.failIfWorse,
    junit: null,
    summaryFile: null,
    exitCode: 0,
  };
  summary.exitCode = first.run.exitCode === 0 && second.run.exitCode === 0 && !summary.gateFailed ? 0 : 1;
  if (dryRun) return summary;
  for (const [side, report] of [
    [sa.result, sa.findings],
    [sb.result, sb.findings],
  ] as const) {
    await mkdir(join(out, side.side.toLowerCase()), { recursive: true });
    await writeFile(side.findingsFile, `${JSON.stringify(report, null, 2)}\n`);
    if (side.sessions > 0) {
      // The per-design report is a convenience: a missing viewer build must not fail the comparison.
      try {
        await writeReport({ sessions: side.sessionsDir, out: join(out, side.side.toLowerCase(), 'report.html'), json: false });
      } catch (e) {
        deps.onProgress?.(`report for ${side.side} not written: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
  }
  const file = join(out, 'compare.json');
  summary.file = file;
  if (args.junit !== undefined) {
    summary.junit = resolve(args.junit);
    await mkdir(dirname(summary.junit), { recursive: true });
    await writeFile(summary.junit, compareToJunit(summary));
  }
  if (args.summary !== undefined) {
    summary.summaryFile = resolve(args.summary);
    await mkdir(dirname(summary.summaryFile), { recursive: true });
    await appendFile(summary.summaryFile, compareToMarkdown(summary));
  }
  await writeFile(file, `${JSON.stringify({ ...summary, a: { ...summary.a, run: undefined }, b: { ...summary.b, run: undefined } }, null, 2)}\n`);
  return summary;
}

const pct = (n: number): string => `${String(Math.round(n * 100))}%`;

function sideLine(label: string, r: SideResult): string {
  const f = r.findings;
  return `${label.padEnd(15)} ${String(r.completed).padStart(2)}/${String(r.sessions).padEnd(3)} ${pct(r.completionRate).padStart(4)}   median ${String(r.medianSteps).padStart(4)} steps   ${String(f.HIGH)} HIGH, ${String(f.MEDIUM)} MEDIUM, ${String(f.LOW)} LOW`;
}

/** A plain-text side-by-side summary. */
export function formatCompare(summary: CompareSummary): string[] {
  if (summary.dryRun) return [`Dry run: ${String(summary.a.run.estimate.sessions)} session(s) planned on each design; nothing was executed.`];
  const { a, b } = summary;
  const lines = [`A  ${a.url}`, `B  ${b.url}`, '', 'Sessions        done        steps            findings', sideLine('A', a), sideLine('B', b)];
  const kinds = [...new Set([...Object.keys(a.signals), ...Object.keys(b.signals)])].sort();
  if (kinds.length > 0) {
    lines.push('', 'Friction signals (A | B)');
    for (const kind of kinds) lines.push(`  ${kind.padEnd(16)} ${String(a.signals[kind] ?? 0).padStart(3)} | ${String(b.signals[kind] ?? 0)}`);
  }
  const byScore = (x: DiffableFinding, y: DiffableFinding): number => y.score - x.score || x.id.localeCompare(y.id);
  const section = (title: string, rows: string[]): void => {
    if (rows.length === 0) return;
    lines.push('', `${title} (${String(rows.length)})`);
    for (const row of rows) lines.push(`  ${row}`);
  };
  section('Only on A', [...summary.onlyA].sort(byScore).map((f) => `${f.severity.padEnd(6)} ${f.title}`));
  section('Only on B', [...summary.onlyB].sort(byScore).map((f) => `${f.severity.padEnd(6)} ${f.title}`));
  section('Worse on A', summary.worseOnA.map((p) => `${p.a.severity} on A, ${p.b.severity} on B  ${p.a.title}`));
  section('Worse on B', summary.worseOnB.map((p) => `${p.a.severity} on A, ${p.b.severity} on B  ${p.b.title}`));
  section('On both, same severity', summary.sharedSame.map((p) => `${p.a.severity.padEnd(6)} ${p.a.title}`));
  lines.push('', summary.leader === 'tie' ? `Tie: ${summary.reason}` : `${summary.leader} is better: ${summary.reason}`);
  if (summary.gateFailed) lines.push('Failing: --fail-if-worse and A, the baseline, did better than B, the candidate.');
  if (summary.file) lines.push(`Comparison: ${summary.file}`, `Findings: ${a.findingsFile}, ${b.findingsFile}`);
  if (summary.junit) lines.push(`JUnit report: ${summary.junit}`);
  if (summary.summaryFile) lines.push(`Summary appended to: ${summary.summaryFile}`);
  return lines;
}
