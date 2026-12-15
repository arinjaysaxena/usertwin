import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import {
  FINDINGS_REPORT_VERSION,
  buildFindingsReport,
  diffFindings,
  findingsReportSchema,
  formatDiff,
  loadSessions,
  type FindingsDiff,
  type FindingsReport,
} from '@usertwin/core';
import type { DiffArgs, FindingsArgs } from './args.js';
import { applyIgnoreList, loadIgnoreList } from './ignore.js';
import { diffToJunit, diffToSarif, findingsToAnnotations, findingsToJunit, findingsToSarif } from './junit.js';
import { diffToMarkdown, findingsToMarkdown } from './summary.js';

/** A findings file that cannot be read or is not a findings file. */
export class FindingsReportError extends Error {
  override readonly name = 'FindingsReportError';
}

export async function loadFindingsReport(file: string): Promise<FindingsReport> {
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch (error) {
    throw new FindingsReportError(`cannot read findings ${file}: ${error instanceof Error ? error.message : String(error)}`);
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new FindingsReportError(`findings ${file} is not valid JSON`);
  }
  const parsed = findingsReportSchema.safeParse(json);
  if (!parsed.success) {
    const detail = parsed.error.issues
      .slice(0, 3)
      .map((i) => `${i.path.join('.') || 'file'}: ${i.message}`)
      .join('; ');
    throw new FindingsReportError(`${file} is not a version ${String(FINDINGS_REPORT_VERSION)} findings file (${detail}). Create one with: usertwin findings`);
  }
  return parsed.data as FindingsReport;
}

export interface FindingsSummary {
  file: string;
  /** The JUnit XML report, when `--junit` asked for one. */
  junit: string | null;
  /** The SARIF log, when `--sarif` asked for one. */
  sarif: string | null;
  /** The Markdown summary file the findings were appended to, when `--summary` asked for one. */
  summaryFile: string | null;
  /** GitHub Actions annotation commands, one per finding, when `--annotations` asked for them. */
  annotations: string[];
  sessions: number;
  completed: number;
  findings: { HIGH: number; MEDIUM: number; LOW: number };
  /** Findings left out of the file and the gate because the ignore list accepts them. */
  ignored: number;
  /** Ignore-list ids that matched no finding (fixed, or mistyped). */
  unmatchedIgnores: string[];
  /** The `--fail-on` threshold, or null when the command only exports. */
  failOn: 'HIGH' | 'MEDIUM' | 'LOW' | null;
  /** Process exit code: 1 when a finding at or above `failOn` exists. */
  exitCode: 0 | 1;
}

/** Build the findings of the recorded sessions and write them to a file `usertwin diff` can compare. */
export async function writeFindings(args: FindingsArgs): Promise<FindingsSummary> {
  const sessions = await loadSessions(resolve(args.sessions));
  const built = buildFindingsReport(sessions);
  const { kept, ignored, unmatched } = applyIgnoreList(built.findings, await loadIgnoreList(args.ignore));
  const report = { ...built, findings: kept };
  const file = resolve(args.out);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, `${JSON.stringify(report, null, 2)}\n`);
  let junit: string | null = null;
  if (args.junit !== undefined) {
    junit = resolve(args.junit);
    await mkdir(dirname(junit), { recursive: true });
    await writeFile(junit, findingsToJunit(report.findings, args.failOn));
  }
  let sarif: string | null = null;
  if (args.sarif !== undefined) {
    sarif = resolve(args.sarif);
    await mkdir(dirname(sarif), { recursive: true });
    await writeFile(sarif, findingsToSarif(report.findings));
  }
  let summaryFile: string | null = null;
  if (args.summary !== undefined) {
    summaryFile = resolve(args.summary);
    await mkdir(dirname(summaryFile), { recursive: true });
    await appendFile(summaryFile, findingsToMarkdown(report.findings, { sessions: report.sessions.total, completed: report.sessions.completed }));
  }
  const count = (severity: 'HIGH' | 'MEDIUM' | 'LOW'): number => report.findings.filter((f) => f.severity === severity).length;
  const findings = { HIGH: count('HIGH'), MEDIUM: count('MEDIUM'), LOW: count('LOW') };
  const failing = args.failOn === null ? 0 : args.failOn === 'HIGH' ? findings.HIGH : args.failOn === 'MEDIUM' ? findings.HIGH + findings.MEDIUM : findings.HIGH + findings.MEDIUM + findings.LOW;
  const annotations = args.annotations ? findingsToAnnotations(report.findings) : [];
  return { file, junit, sarif, summaryFile, annotations, sessions: report.sessions.total, completed: report.sessions.completed, findings, ignored: ignored.length, unmatchedIgnores: unmatched, failOn: args.failOn, exitCode: failing > 0 ? 1 : 0 };
}

export function formatFindings(summary: FindingsSummary): string[] {
  const { HIGH, MEDIUM, LOW } = summary.findings;
  const lines = [
    ...summary.annotations,
    `${String(summary.sessions)} sessions · ${String(summary.completed)} completed · ${String(HIGH)} HIGH, ${String(MEDIUM)} MEDIUM, ${String(LOW)} LOW findings`,
    `Findings: ${summary.file}`,
  ];
  if (summary.junit !== null) lines.push(`JUnit report: ${summary.junit}`);
  if (summary.sarif !== null) lines.push(`SARIF log: ${summary.sarif}`);
  if (summary.summaryFile !== null) lines.push(`Summary appended to: ${summary.summaryFile}`);
  if (summary.ignored > 0) lines.push(`Ignored ${String(summary.ignored)} accepted finding(s)`);
  if (summary.unmatchedIgnores.length > 0) lines.push(`Warning: ${String(summary.unmatchedIgnores.length)} ignore entr${summary.unmatchedIgnores.length === 1 ? 'y matches' : 'ies match'} no finding: ${summary.unmatchedIgnores.join(', ')}`);
  if (summary.failOn !== null && summary.exitCode === 1) lines.push(`Failing: found at least one ${summary.failOn} or higher finding (--fail-on ${summary.failOn})`);
  return lines;
}

export interface DiffSummary extends FindingsDiff {
  /** Findings dropped from the baseline and the current run because the ignore list accepts them. */
  ignored: number;
  /** Ignore-list ids that matched no finding in either run (fixed, or mistyped). */
  unmatchedIgnores: string[];
  /** The Markdown summary file the diff was appended to, when `--summary` asked for one. */
  summaryFile: string | null;
  /** The JUnit XML report, when `--junit` asked for one. */
  junit: string | null;
  /** The SARIF log, when `--sarif` asked for one. */
  sarif: string | null;
  /** Process exit code: 0 no regression, 1 regression. */
  exitCode: 0 | 1;
}

export async function compareFindings(args: DiffArgs): Promise<DiffSummary> {
  const [baseline, current] = await Promise.all([loadFindingsReport(resolve(args.baseline)), loadFindingsReport(resolve(args.current))]);
  const list = await loadIgnoreList(args.ignore);
  const before = applyIgnoreList(baseline.findings, list);
  const after = applyIgnoreList(current.findings, list);
  const diff = diffFindings({ ...baseline, findings: before.kept }, { ...current, findings: after.kept }, { completionTolerance: args.tolerance });
  const unmatchedIgnores = before.unmatched.filter((id) => after.unmatched.includes(id));
  let summaryFile: string | null = null;
  if (args.summary !== undefined) {
    summaryFile = resolve(args.summary);
    await mkdir(dirname(summaryFile), { recursive: true });
    await appendFile(summaryFile, diffToMarkdown(diff));
  }
  let junit: string | null = null;
  if (args.junit !== undefined) {
    junit = resolve(args.junit);
    await mkdir(dirname(junit), { recursive: true });
    await writeFile(junit, diffToJunit(diff));
  }
  let sarif: string | null = null;
  if (args.sarif !== undefined) {
    sarif = resolve(args.sarif);
    await mkdir(dirname(sarif), { recursive: true });
    await writeFile(sarif, diffToSarif(diff));
  }
  return { ...diff, ignored: new Set([...before.ignored, ...after.ignored].map((f) => f.id)).size, unmatchedIgnores, summaryFile, junit, sarif, exitCode: diff.regression ? 1 : 0 };
}

export { formatDiff };
