import type { DiffableFinding, FindingsDiff, FindingsReport } from '@usertwin/core';

/** Hidden marker that lets a later run find and update its own comment. */
export const COMMENT_MARKER = '<!-- usertwin:sticky-comment -->';

export interface CommentData {
  url: string;
  task: string;
  report: FindingsReport;
  /** Absent when there is no baseline file yet. */
  diff: FindingsDiff | undefined;
  baselinePath: string;
  failOnNewHigh: boolean;
}

const pct = (n: number): string => `${String(Math.round(n * 100))}%`;
const cell = (text: string): string => text.replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim();
const row = (f: DiffableFinding): string => `| ${f.severity} | ${cell(f.title)} | ${String(f.sessionsAffected)}/${String(f.sessionsTotal)} |`;

function table(findings: readonly DiffableFinding[]): string[] {
  if (findings.length === 0) return [];
  return ['| Severity | Finding | Sessions |', '| --- | --- | --- |', ...findings.map(row), ''];
}

/** Markdown body of the pull-request comment. */
export function renderComment(data: CommentData): string {
  const { report, diff } = data;
  const lines = [COMMENT_MARKER, '## usertwin UX check', ''];
  lines.push(`Task: ${cell(data.task)}  `, `Preview: ${data.url}`, '');
  lines.push(`${String(report.sessions.total)} sessions · ${String(report.sessions.completed)} completed (${pct(report.sessions.total === 0 ? 0 : report.sessions.completed / report.sessions.total)})`, '');
  if (!diff) {
    lines.push(`No baseline found at \`${data.baselinePath}\`, so nothing was compared. To start tracking regressions, commit the findings of a good run there (\`usertwin findings --out ${data.baselinePath}\`).`, '');
    if (report.findings.length > 0) lines.push('### Findings', '', ...table(report.findings));
    else lines.push('No friction findings.', '');
    return lines.join('\n');
  }
  const verdict = diff.regression
    ? diff.newHigh.length > 0
      ? `**${String(diff.newHigh.length)} new HIGH finding(s)**${data.failOnNewHigh ? ' - this check fails' : ''}`
      : '**Completion rate fell**'
    : 'No regression against the baseline';
  const sign = diff.completion.delta > 0 ? '+' : '';
  lines.push(`${verdict}. Completion ${pct(diff.completion.baseline)} → ${pct(diff.completion.current)} (${sign}${String(Math.round(diff.completion.delta * 100))} pts).`, '');
  if (diff.added.length > 0) lines.push('### New findings', '', ...table(diff.added));
  if (diff.worse.length > 0) lines.push('### Got worse', '', ...table(diff.worse.map((c) => c.after)));
  if (diff.resolved.length > 0) lines.push('### Resolved', '', ...table(diff.resolved));
  if (diff.improved.length > 0) lines.push('### Improved', '', ...table(diff.improved.map((c) => c.after)));
  if (diff.added.length + diff.worse.length + diff.resolved.length + diff.improved.length === 0) lines.push('Findings are unchanged.', '');
  return lines.join('\n');
}

export interface GithubTarget {
  repository: string;
  issueNumber: number;
  token: string;
  apiUrl?: string;
}

type FetchLike = (url: string, init?: RequestInit) => Promise<Pick<Response, 'ok' | 'status' | 'json' | 'text'>>;

interface ExistingComment {
  id: number;
  body?: string;
}

/**
 * Create the comment, or update the one this action posted earlier on the same pull request, so a
 * PR gets one comment that follows its latest run instead of one per push.
 */
export async function postStickyComment(target: GithubTarget, body: string, fetchImpl: FetchLike = fetch): Promise<'created' | 'updated'> {
  const base = `${(target.apiUrl ?? 'https://api.github.com').replace(/\/+$/, '')}/repos/${target.repository}`;
  const headers = {
    authorization: `Bearer ${target.token}`,
    accept: 'application/vnd.github+json',
    'content-type': 'application/json',
    'x-github-api-version': '2022-11-28',
  };
  const call = async (url: string, init?: RequestInit): Promise<unknown> => {
    const res = await fetchImpl(url, { headers, ...init });
    if (!res.ok) throw new Error(`GitHub API ${init?.method ?? 'GET'} ${url.replace(base, '')} failed (${String(res.status)}): ${(await res.text().catch(() => '')).slice(0, 200)}`);
    return res.json();
  };

  let existing: ExistingComment | undefined;
  for (let page = 1; !existing; page++) {
    const batch = (await call(`${base}/issues/${String(target.issueNumber)}/comments?per_page=100&page=${String(page)}`)) as ExistingComment[];
    existing = batch.find((c) => c.body?.includes(COMMENT_MARKER));
    if (batch.length < 100) break;
  }
  if (existing) {
    await call(`${base}/issues/comments/${String(existing.id)}`, { method: 'PATCH', body: JSON.stringify({ body }) });
    return 'updated';
  }
  await call(`${base}/issues/${String(target.issueNumber)}/comments`, { method: 'POST', body: JSON.stringify({ body }) });
  return 'created';
}
