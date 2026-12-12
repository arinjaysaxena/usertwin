import { mkdir, readFile, writeFile } from 'node:fs/promises';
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
  sessions: number;
  completed: number;
  findings: { HIGH: number; MEDIUM: number; LOW: number };
  /** The `--fail-on` threshold, or null when the command only exports. */
  failOn: 'HIGH' | 'MEDIUM' | 'LOW' | null;
  /** Process exit code: 1 when a finding at or above `failOn` exists. */
  exitCode: 0 | 1;
}

/** Build the findings of the recorded sessions and write them to a file `usertwin diff` can compare. */
export async function writeFindings(args: FindingsArgs): Promise<FindingsSummary> {
  const sessions = await loadSessions(resolve(args.sessions));
  const report = buildFindingsReport(sessions);
  const file = resolve(args.out);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, `${JSON.stringify(report, null, 2)}\n`);
  const count = (severity: 'HIGH' | 'MEDIUM' | 'LOW'): number => report.findings.filter((f) => f.severity === severity).length;
  const findings = { HIGH: count('HIGH'), MEDIUM: count('MEDIUM'), LOW: count('LOW') };
  const failing = args.failOn === null ? 0 : args.failOn === 'HIGH' ? findings.HIGH : args.failOn === 'MEDIUM' ? findings.HIGH + findings.MEDIUM : findings.HIGH + findings.MEDIUM + findings.LOW;
  return { file, sessions: report.sessions.total, completed: report.sessions.completed, findings, failOn: args.failOn, exitCode: failing > 0 ? 1 : 0 };
}

export function formatFindings(summary: FindingsSummary): string[] {
  const { HIGH, MEDIUM, LOW } = summary.findings;
  const lines = [
    `${String(summary.sessions)} sessions · ${String(summary.completed)} completed · ${String(HIGH)} HIGH, ${String(MEDIUM)} MEDIUM, ${String(LOW)} LOW findings`,
    `Findings: ${summary.file}`,
  ];
  if (summary.failOn !== null && summary.exitCode === 1) lines.push(`Failing: found at least one ${summary.failOn} or higher finding (--fail-on ${summary.failOn})`);
  return lines;
}

export interface DiffSummary extends FindingsDiff {
  /** Process exit code: 0 no regression, 1 regression. */
  exitCode: 0 | 1;
}

export async function compareFindings(args: DiffArgs): Promise<DiffSummary> {
  const [baseline, current] = await Promise.all([loadFindingsReport(resolve(args.baseline)), loadFindingsReport(resolve(args.current))]);
  const diff = diffFindings(baseline, current, { completionTolerance: args.tolerance });
  return { ...diff, exitCode: diff.regression ? 1 : 0 };
}

export { formatDiff };
