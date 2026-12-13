import type { DiffableFinding } from '@usertwin/core';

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
