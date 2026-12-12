import type { DiffableFinding } from '@usertwin/core';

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
