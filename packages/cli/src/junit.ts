import type { DiffableFinding, FindingsDiff } from '@usertwin/core';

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

/**
 * The findings as a SARIF 2.1.0 log for code-scanning dashboards. One rule per friction signal kind, one result per
 * finding. A finding lives on a page, not in a source file, so results carry a logical location (the element and URL
 * pattern) instead of a file region, and the finding id is the stable fingerprint across runs.
 */
export function findingsToSarif(findings: readonly DiffableFinding[]): string {
  const kinds = [...new Set(findings.map((f) => f.signalKinds[0] ?? 'UNKNOWN'))].sort();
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
        results: findings.map((f) => ({
          ruleId: `usertwin/${f.signalKinds[0] ?? 'UNKNOWN'}`,
          level: SARIF_LEVEL[f.severity],
          message: { text: `${f.title}. ${describe(f)}` },
          locations: [
            {
              logicalLocations: [{ name: f.fingerprint.name, fullyQualifiedName: `${f.fingerprint.urlPattern} > ${f.fingerprint.role} "${f.fingerprint.name}"`, kind: 'element' }],
            },
          ],
          partialFingerprints: { 'usertwinFindingId/v1': f.id },
          properties: { severity: f.severity, score: f.score, sessionsAffected: f.sessionsAffected, sessionsTotal: f.sessionsTotal, personas: f.personas, selector: f.fingerprint.selector },
        })),
      },
    ],
  };
  return `${JSON.stringify(log, null, 2)}\n`;
}
