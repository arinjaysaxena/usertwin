import type { DiffableFinding, FindingsDiff } from '@usertwin/core';
import type { ReplaySummary } from './replay.js';
import type { RunSummary } from './run.js';

type Severity = DiffableFinding['severity'];

const RANK: Record<Severity, number> = { HIGH: 3, MEDIUM: 2, LOW: 1 };

/** Characters XML 1.0 cannot carry at all; everything else is escaped. */
// eslint-disable-next-line no-control-regex
const ILLEGAL_XML = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g;

function escapeXml(text: string): string {
  return text
    .replace(ILLEGAL_XML, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/\n/g, '&#10;')
    .replace(/\r/g, '&#13;')
    .replace(/\t/g, '&#9;');
}

/** Whether a finding counts as a failed test: at or above the threshold, or any finding when there is none. */
export function failsGate(severity: Severity, failOn: Severity | null): boolean {
  return failOn === null || RANK[severity] >= RANK[failOn];
}

function escapeCommandData(text: string): string {
  return text.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
}

function escapeCommandProperty(text: string): string {
  return escapeCommandData(text).replace(/:/g, '%3A').replace(/,/g, '%2C');
}

const ANNOTATION: Record<Severity, string> = { HIGH: 'error', MEDIUM: 'warning', LOW: 'notice' };

/**
 * The findings as GitHub Actions workflow commands, one annotation per finding on the run's summary:
 * HIGH is an error, MEDIUM a warning and LOW a notice. Printed to stdout, they appear without a report file.
 */
export function findingsToAnnotations(findings: readonly DiffableFinding[]): string[] {
  return findings.map((f) => {
    const where = `${f.fingerprint.role} "${f.fingerprint.name}" on ${f.fingerprint.urlPattern}`;
    const detail = `${where}: ${String(f.sessionsAffected)} of ${String(f.sessionsTotal)} sessions affected (${f.personas.join(', ')}); signals ${f.signalKinds.join(', ')}; id ${f.id}`;
    return `::${ANNOTATION[f.severity]} title=${escapeCommandProperty(`UX ${f.severity}: ${f.title}`)}::${escapeCommandData(detail)}`;
  });
}

function describe(f: DiffableFinding): string {
  return `${f.fingerprint.role} "${f.fingerprint.name}" on ${f.fingerprint.urlPattern}: ${String(f.sessionsAffected)} of ${String(f.sessionsTotal)} sessions affected (${f.personas.join(', ')}); signals ${f.signalKinds.join(', ')}; id ${f.id}`;
}

/**
 * What got worse between two findings files as GitHub Actions workflow commands: one annotation per new finding
 * and per escalated finding (HIGH an error, MEDIUM a warning, LOW a notice), plus an error when the completion rate fell.
 * Resolved and improved findings are not annotated.
 */
export function diffToAnnotations(diff: FindingsDiff): string[] {
  const lines: string[] = [];
  const pct = (rate: number): string => `${String(Math.round(rate * 100))}%`;
  if (diff.regression && diff.completion.delta < 0) {
    lines.push(`::error title=${escapeCommandProperty('UX regression: completion rate fell')}::${escapeCommandData(`Completion ${pct(diff.completion.baseline)} -> ${pct(diff.completion.current)}`)}`);
  }
  for (const f of diff.added) lines.push(`::${ANNOTATION[f.severity]} title=${escapeCommandProperty(`New UX ${f.severity}: ${f.title}`)}::${escapeCommandData(describe(f))}`);
  for (const c of diff.worse) {
    lines.push(`::${ANNOTATION[c.after.severity]} title=${escapeCommandProperty(`Worse UX ${c.before.severity} -> ${c.after.severity}: ${c.after.title}`)}::${escapeCommandData(describe(c.after))}`);
  }
  return lines;
}

/**
 * The findings as a JUnit XML report, one test case per finding, so CI systems that read test results
 * (GitHub, GitLab, Jenkins, Azure) list each UX problem as a failed test.
 */
export function findingsToJunit(findings: readonly DiffableFinding[], failOn: Severity | null): string {
  const failures = findings.filter((f) => failsGate(f.severity, failOn)).length;
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<testsuite name="usertwin" tests="${String(findings.length)}" failures="${String(failures)}" errors="0" skipped="0">`,
  ];
  for (const f of findings) {
    const name = `[${f.severity}] ${f.title}`;
    lines.push(`  <testcase classname="usertwin.${f.severity}" name="${escapeXml(name)}">`);
    if (failsGate(f.severity, failOn)) {
      const body = [
        `id: ${f.id}`,
        `severity: ${f.severity} (score ${String(f.score)})`,
        `affected: ${String(f.sessionsAffected)} of ${String(f.sessionsTotal)} sessions (${String(f.sessionsFailed)} did not complete)`,
        `personas: ${f.personas.join(', ')}`,
        `signals: ${f.signalKinds.join(', ')}`,
        `element: ${f.fingerprint.role} "${f.fingerprint.name}" (${f.fingerprint.selector}) on ${f.fingerprint.urlPattern}`,
      ].join('\n');
      lines.push(`    <failure type="${f.severity}" message="${escapeXml(f.title)}">${escapeXml(body)}</failure>`);
    }
    lines.push('  </testcase>');
  }
  lines.push('</testsuite>', '');
  return lines.join('\n');
}

const SARIF_LEVEL: Record<Severity, string> = { HIGH: 'error', MEDIUM: 'warning', LOW: 'note' };

type BaselineState = 'new' | 'updated' | 'absent' | 'unchanged';

interface SarifEntry {
  finding: DiffableFinding;
  /** Set for diff logs: how the finding relates to the baseline run. */
  baselineState?: BaselineState;
  /** Extra text after the finding's own description. */
  note?: string;
}

function buildSarif(entries: readonly SarifEntry[]): string {
  const kinds = [...new Set(entries.map((e) => e.finding.signalKinds[0] ?? 'UNKNOWN'))].sort();
  const log = {
    $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
    version: '2.1.0',
    runs: [
      {
        tool: {
          driver: {
            name: 'usertwin',
            informationUri: 'https://github.com/arinjaysaxena/usertwin',
            rules: kinds.map((kind) => ({ id: `usertwin/${kind}`, name: kind, shortDescription: { text: `Friction signal ${kind}` } })),
          },
        },
        results: entries.map(({ finding: f, baselineState, note }) => ({
          ruleId: `usertwin/${f.signalKinds[0] ?? 'UNKNOWN'}`,
          level: SARIF_LEVEL[f.severity],
          message: { text: `${f.title}. ${describe(f)}${note === undefined ? '' : ` ${note}`}` },
          locations: [
            {
              logicalLocations: [{ name: f.fingerprint.name, fullyQualifiedName: `${f.fingerprint.urlPattern} > ${f.fingerprint.role} "${f.fingerprint.name}"`, kind: 'element' }],
            },
          ],
          partialFingerprints: { 'usertwinFindingId/v1': f.id },
          ...(baselineState === undefined ? {} : { baselineState }),
          properties: { severity: f.severity, score: f.score, sessionsAffected: f.sessionsAffected, sessionsTotal: f.sessionsTotal, personas: f.personas, selector: f.fingerprint.selector },
        })),
      },
    ],
  };
  return `${JSON.stringify(log, null, 2)}\n`;
}

/**
 * The findings as a SARIF 2.1.0 log for code-scanning dashboards. One rule per friction signal kind, one result per
 * finding. A finding lives on a page, not in a source file, so results carry a logical location (the element and URL
 * pattern) instead of a file region, and the finding id is the stable fingerprint across runs.
 */
export function findingsToSarif(findings: readonly DiffableFinding[]): string {
  return buildSarif(findings.map((finding) => ({ finding })));
}

/**
 * The regression diff as a SARIF 2.1.0 log: new findings are `new`, escalated ones `updated`, resolved ones `absent`
 * (so a code-scanning dashboard closes them) and everything else `unchanged`, each with the current severity as level.
 */
export function diffToSarif(diff: FindingsDiff): string {
  return buildSarif([
    ...diff.added.map((finding): SarifEntry => ({ finding, baselineState: 'new' })),
    ...diff.worse.map((c): SarifEntry => ({ finding: c.after, baselineState: 'updated', note: `Severity rose from ${c.before.severity} to ${c.after.severity}.` })),
    ...diff.resolved.map((finding): SarifEntry => ({ finding, baselineState: 'absent' })),
    ...diff.improved.map((c): SarifEntry => ({ finding: c.after, baselineState: 'unchanged', note: `Severity fell from ${c.before.severity} to ${c.after.severity}.` })),
    ...diff.unchanged.map((c): SarifEntry => ({ finding: c.after, baselineState: 'unchanged' })),
  ]);
}

/**
 * The regression diff as a JUnit XML report. Failed test cases: a completion rate that fell (when the diff counts it
 * as a regression), each new finding and each escalated one. Resolved, improved and unchanged findings, and a steady
 * completion rate, are passing cases, so a green run still lists what was checked.
 */
export function diffToJunit(diff: FindingsDiff): string {
  const pct = (rate: number): string => `${String(Math.round(rate * 100))}%`;
  const cases: { classname: string; name: string; failure?: { type: string; message: string; body: string } }[] = [];
  const completionFell = diff.regression && diff.completion.delta < 0;
  const completionText = `Completion ${pct(diff.completion.baseline)} -> ${pct(diff.completion.current)}`;
  cases.push({
    classname: 'usertwin.diff.completion',
    name: 'completion rate',
    ...(completionFell ? { failure: { type: 'COMPLETION', message: 'Completion rate fell', body: completionText } } : {}),
  });
  for (const f of diff.added) cases.push({ classname: `usertwin.diff.new.${f.severity}`, name: `new [${f.severity}] ${f.title}`, failure: { type: f.severity, message: `New finding: ${f.title}`, body: describe(f) } });
  for (const c of diff.worse) {
    const change = `${c.before.severity} -> ${c.after.severity}`;
    cases.push({ classname: `usertwin.diff.worse.${c.after.severity}`, name: `worse [${change}] ${c.after.title}`, failure: { type: c.after.severity, message: `Severity rose ${change}: ${c.after.title}`, body: describe(c.after) } });
  }
  for (const f of diff.resolved) cases.push({ classname: 'usertwin.diff.resolved', name: `resolved [${f.severity}] ${f.title}` });
  for (const c of diff.improved) cases.push({ classname: 'usertwin.diff.improved', name: `improved [${c.before.severity} -> ${c.after.severity}] ${c.after.title}` });
  for (const c of diff.unchanged) cases.push({ classname: 'usertwin.diff.unchanged', name: `unchanged [${c.after.severity}] ${c.after.title}` });
  const failures = cases.filter((c) => c.failure !== undefined).length;
  const lines = ['<?xml version="1.0" encoding="UTF-8"?>', `<testsuite name="usertwin-diff" tests="${String(cases.length)}" failures="${String(failures)}" errors="0" skipped="0">`];
  for (const c of cases) {
    lines.push(`  <testcase classname="${escapeXml(c.classname)}" name="${escapeXml(c.name)}">`);
    if (c.failure !== undefined) lines.push(`    <failure type="${escapeXml(c.failure.type)}" message="${escapeXml(c.failure.message)}">${escapeXml(c.failure.body)}</failure>`);
    lines.push('  </testcase>');
  }
  lines.push('</testsuite>', '');
  return lines.join('\n');
}

/**
 * A diverged replay as a GitHub Actions error annotation naming the step and the reason; none when the recording was
 * reproduced. Printed to stdout, it appears on the run's summary without a report file.
 */
export function replayToAnnotations(summary: Pick<ReplaySummary, 'source' | 'replayId' | 'baseUrl' | 'reproduced' | 'steps' | 'matched' | 'divergedAt' | 'reason'>): string[] {
  if (summary.reproduced) return [];
  const message = `diverged at step ${String(summary.divergedAt ?? 0)} after ${String(summary.matched)}/${String(summary.steps)} matching steps`;
  const where = summary.baseUrl ? ` against ${summary.baseUrl}` : '';
  const detail = `${message}${where}: ${summary.reason ?? 'unknown reason'} (recording ${summary.source})`;
  return [`::error title=${escapeCommandProperty('UX replay diverged')}::${escapeCommandData(detail)}`];
}

/**
 * A replay as a JUnit XML report with one test case: it passes when the recorded session was reproduced
 * step for step and fails with the divergence point and reason otherwise, so a UX regression test
 * shows up in CI test views.
 */
export function replayToJunit(summary: Pick<ReplaySummary, 'source' | 'replayId' | 'baseUrl' | 'reproduced' | 'steps' | 'matched' | 'divergedAt' | 'reason'>): string {
  const name = escapeXml(`replay ${summary.replayId.replace(/-replay$/, '')}${summary.baseUrl ? ` against ${summary.baseUrl}` : ''}`);
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<testsuite name="usertwin replay" tests="1" failures="${summary.reproduced ? '0' : '1'}" errors="0" skipped="0">`,
  ];
  if (summary.reproduced) {
    lines.push(`  <testcase classname="usertwin.replay" name="${name}"/>`);
  } else {
    const message = `diverged at step ${String(summary.divergedAt ?? 0)} after ${String(summary.matched)}/${String(summary.steps)} matching steps`;
    lines.push(
      `  <testcase classname="usertwin.replay" name="${name}">`,
      `    <failure type="replay-diverged" message="${escapeXml(message)}">${escapeXml(`${message}: ${summary.reason ?? 'unknown reason'} (recording ${summary.source})`)}</failure>`,
      '  </testcase>',
    );
  }
  lines.push('</testsuite>', '');
  return lines.join('\n');
}

/** What a run report needs from the run: the sessions and whether the run was cut short. */
export type RunReportInput = Pick<RunSummary, 'url' | 'sessions' | 'skippedForBudget' | 'skippedTasks'>;

interface JunitCase {
  classname: string;
  name: string;
  failure?: { type: string; message: string; body: string };
}

/**
 * One case per session, plus one failed case when the run was cut short. `label` tags a design in a comparison
 * (`A` or `B`) so that the two sides' cases keep distinct names.
 */
function sessionCases(summary: RunReportInput, label?: string): JunitCase[] {
  const tag = label === undefined ? '' : `[${label}]`;
  const group = label === undefined ? 'usertwin.run' : `usertwin.compare.${label}`;
  const cases: JunitCase[] = [];
  for (const s of summary.sessions) {
    const name = `${tag}[${s.persona}] ${s.task} (${s.id})`;
    if (s.status === 'done') {
      cases.push({ classname: `${group}.${s.persona}`, name });
      continue;
    }
    const signals = Object.entries(s.signals).map(([kind, n]) => `${kind} x${String(n)}`);
    const body = [
      `session: ${s.id}`,
      `url: ${summary.url}`,
      `persona: ${s.persona}`,
      `task: ${s.task}`,
      `status: ${s.status} after ${String(s.steps)} steps`,
      ...(s.endReason === undefined ? [] : [`reason: ${s.endReason}`]),
      ...(signals.length === 0 ? [] : [`signals: ${signals.join(', ')}`]),
    ].join('\n');
    cases.push({ classname: `${group}.${s.persona}`, name, failure: { type: s.status, message: `${s.status} after ${String(s.steps)} steps${s.endReason === undefined ? '' : `: ${s.endReason}`}`, body } });
  }
  const notRun = summary.skippedForBudget + summary.skippedTasks;
  if (notRun > 0) {
    const parts = [
      ...(summary.skippedForBudget > 0 ? [`${String(summary.skippedForBudget)} session(s) skipped by --max-tokens`] : []),
      ...(summary.skippedTasks > 0 ? [`${String(summary.skippedTasks)} journey task(s) not run after an earlier task was not completed or --max-tokens was reached`] : []),
    ];
    cases.push({ classname: group, name: `${tag ? `${tag} ` : ''}all planned sessions ran`, failure: { type: 'incomplete-run', message: 'The run did not cover every planned session', body: parts.join('\n') } });
  }
  return cases;
}

function renderSuite(name: string, cases: readonly JunitCase[]): string {
  const failures = cases.filter((c) => c.failure !== undefined).length;
  const lines = ['<?xml version="1.0" encoding="UTF-8"?>', `<testsuite name="${escapeXml(name)}" tests="${String(cases.length)}" failures="${String(failures)}" errors="0" skipped="0">`];
  for (const c of cases) {
    if (c.failure === undefined) {
      lines.push(`  <testcase classname="${escapeXml(c.classname)}" name="${escapeXml(c.name)}"/>`);
      continue;
    }
    lines.push(
      `  <testcase classname="${escapeXml(c.classname)}" name="${escapeXml(c.name)}">`,
      `    <failure type="${escapeXml(c.failure.type)}" message="${escapeXml(c.failure.message)}">${escapeXml(c.failure.body)}</failure>`,
      '  </testcase>',
    );
  }
  lines.push('</testsuite>', '');
  return lines.join('\n');
}

/**
 * A run as a JUnit XML report, one test case per session: it passes when the persona completed the task and fails with
 * the end state, the reason and the friction signals otherwise. A run cut short by `--max-tokens` or by a failed journey
 * task adds one more failed case, because the exit code is 1 then too and the missing sessions would otherwise vanish.
 */
export function runToJunit(summary: RunReportInput): string {
  return renderSuite('usertwin run', sessionCases(summary));
}

/** What a comparison report needs: both sides' runs, and the `--fail-if-worse` gate when it was asked for. */
export interface CompareReportInput {
  a: { run: RunReportInput };
  b: { run: RunReportInput };
  failIfWorse: boolean;
  gateFailed: boolean;
  reason: string;
}

/**
 * A comparison as a JUnit XML report: one test case per session on each design (named `[A]` and `[B]`), failing as in
 * a run report, plus a `candidate is not worse than the baseline` case when `--fail-if-worse` was given, which fails
 * when design A did better than design B.
 */
export function compareToJunit(summary: CompareReportInput): string {
  const cases = [...sessionCases(summary.a.run, 'A'), ...sessionCases(summary.b.run, 'B')];
  if (summary.failIfWorse) {
    cases.push({
      classname: 'usertwin.compare',
      name: 'candidate B is not worse than baseline A',
      ...(summary.gateFailed ? { failure: { type: 'worse-than-baseline', message: 'Design A, the baseline, did better than design B, the candidate', body: summary.reason } } : {}),
    });
  }
  return renderSuite('usertwin compare', cases);
}
