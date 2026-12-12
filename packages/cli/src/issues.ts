import { resolve } from 'node:path';
import { ConfigError, buildFindings, loadSessions, type Finding, type Severity } from '@usertwin/core';
import type { IssuesArgs } from './args.js';
import { applyIgnoreList, loadIgnoreList } from './ignore.js';

const SEVERITY_RANK: Record<Severity, number> = { HIGH: 3, MEDIUM: 2, LOW: 1 };
const MAX_EVIDENCE = 6;

/** Hidden marker that ties an issue to a finding, so a later export does not file it twice. */
export const issueMarker = (id: string): string => `<!-- usertwin:finding:${id} -->`;

export interface IssueDraft {
  findingId: string;
  title: string;
  body: string;
  labels: string[];
  severity: Severity;
}

export interface RenderOptions {
  task: string;
  /** Where the sessions directory is published; screenshots become images when set. */
  screenshotBaseUrl: string | undefined;
  labels: string[];
}

const flat = (text: string): string => text.replace(/\s+/g, ' ').trim();

function screenshotUrl(base: string, path: string): string {
  const encoded = path.split('/').map(encodeURIComponent).join('/');
  return `${base.replace(/\/+$/, '')}/${encoded}`;
}

/** Markdown for one finding: what happened, how often, evidence with screenshots, what the users said. */
export function renderIssue(finding: Finding, options: RenderOptions): IssueDraft {
  const { fingerprint: fp } = finding;
  const where = fp.role === 'page' ? `page \`${fp.urlPattern}\`` : `${fp.role}${fp.name ? ` "${flat(fp.name)}"` : ''} on \`${fp.urlPattern}\``;
  const lines = [
    issueMarker(finding.id),
    `**Severity ${finding.severity}** (score ${String(finding.score)}) · ${where}`,
    '',
    `${String(finding.sessionsAffected)} of ${String(finding.sessionsTotal)} synthetic sessions hit this, ${String(finding.sessionsFailed)} of them did not finish the task.`,
    `Personas: ${finding.personas.join(', ')} · Signals: ${finding.signalKinds.join(', ')}`,
    `Task: ${flat(options.task)}`,
    '',
  ];
  if (finding.evidence.length > 0) {
    lines.push('## Evidence', '');
    for (const e of finding.evidence.slice(0, MAX_EVIDENCE)) {
      lines.push(`- **${e.signal}** · ${e.persona}, session \`${e.sessionId}\` step ${String(e.step)}: ${flat(e.detail)}`);
      if (options.screenshotBaseUrl) lines.push('', `  ![step ${String(e.step)} of ${e.sessionId}](${screenshotUrl(options.screenshotBaseUrl, e.screenshot)})`, '');
      else lines.push(`  - screenshot: \`${e.screenshot}\``);
    }
    if (finding.evidence.length > MAX_EVIDENCE) lines.push(`- … and ${String(finding.evidence.length - MAX_EVIDENCE)} more step(s) in the recorded sessions`);
    lines.push('');
  }
  if (finding.quotes.length > 0) {
    lines.push('## What the users said', '');
    for (const q of finding.quotes) lines.push(`> ${flat(q.text)}`, `> — ${q.persona}, step ${String(q.step)}`, '');
  }
  if (finding.a11y.length > 0) {
    lines.push('## Accessibility (axe-core)', '');
    for (const a of finding.a11y) lines.push(`- \`${a.ruleId}\` (${a.impact}): ${flat(a.help)}${a.match === 'element' ? ' - on this element' : ' - on this page'}`);
    lines.push('');
  }
  lines.push('_Filed by `usertwin issues`._');
  return { findingId: finding.id, title: `[usertwin] ${flat(finding.title)}`, body: lines.join('\n'), labels: options.labels, severity: finding.severity };
}

export type FetchLike = (url: string, init?: RequestInit) => Promise<Pick<Response, 'ok' | 'status' | 'json' | 'text'>>;

export interface IssueTarget {
  repository: string;
  token: string;
  apiUrl?: string;
}

/** Ids of findings that already have an issue (open or closed) carrying the marker. */
export async function existingFindingIds(target: IssueTarget, label: string, fetchImpl: FetchLike = fetch): Promise<Set<string>> {
  const found = new Set<string>();
  const base = apiBase(target);
  for (let page = 1; ; page++) {
    const batch = (await githubCall(target, fetchImpl, `${base}/issues?labels=${encodeURIComponent(label)}&state=all&per_page=100&page=${String(page)}`)) as { body?: string | null; pull_request?: unknown }[];
    for (const issue of batch) {
      if (issue.pull_request) continue;
      for (const m of (issue.body ?? '').matchAll(/<!-- usertwin:finding:([0-9a-z]+) -->/g)) if (m[1]) found.add(m[1]);
    }
    if (batch.length < 100) return found;
  }
}

function apiBase(target: IssueTarget): string {
  return `${(target.apiUrl ?? 'https://api.github.com').replace(/\/+$/, '')}/repos/${target.repository}`;
}

async function githubCall(target: IssueTarget, fetchImpl: FetchLike, url: string, init?: RequestInit): Promise<unknown> {
  const res = await fetchImpl(url, {
    headers: {
      authorization: `Bearer ${target.token}`,
      accept: 'application/vnd.github+json',
      'content-type': 'application/json',
      'x-github-api-version': '2022-11-28',
    },
    ...init,
  });
  if (!res.ok) {
    const hint = res.status === 401 || res.status === 403 ? ' (check that the token may write issues in this repository)' : res.status === 404 ? ' (repository not found, or the token cannot see it)' : '';
    throw new ConfigError(`GitHub API ${init?.method ?? 'GET'} ${url.replace(apiBase(target), '')} failed with ${String(res.status)}${hint}: ${(await res.text().catch(() => '')).slice(0, 200)}`);
  }
  return res.json();
}

export interface IssuesSummary {
  repository: string;
  dryRun: boolean;
  findings: number;
  created: { findingId: string; title: string; severity: Severity; url: string | null }[];
  skippedExisting: string[];
  skippedBelowSeverity: number;
  /** Findings the ignore list accepts; they are not counted in `findings`. */
  ignored: number;
}

export interface IssuesDeps {
  fetch?: FetchLike;
}

/** File one GitHub issue per finding at or above `--min-severity`, skipping findings already filed. */
export async function exportIssues(args: IssuesArgs, env: Record<string, string | undefined>, deps: IssuesDeps = {}): Promise<IssuesSummary> {
  const sessions = await loadSessions(resolve(args.sessions));
  const all: Finding[] = buildFindings(sessions);
  const { kept: findings, ignored } = applyIgnoreList(all, await loadIgnoreList(args.ignore));
  const eligible = findings.filter((f) => SEVERITY_RANK[f.severity] >= SEVERITY_RANK[args.minSeverity]);
  const task = [...new Set(sessions.map((s) => s.task))].join(' | ');
  const drafts = eligible.map((f) => renderIssue(f, { task, screenshotBaseUrl: args.screenshotBaseUrl, labels: [args.label] }));
  const summary: IssuesSummary = {
    repository: args.repo,
    dryRun: args.dryRun,
    findings: findings.length,
    created: [],
    skippedExisting: [],
    skippedBelowSeverity: findings.length - eligible.length,
    ignored: ignored.length,
  };
  if (args.dryRun) {
    summary.created = drafts.map((d) => ({ findingId: d.findingId, title: d.title, severity: d.severity, url: null }));
    return summary;
  }
  const token = env.GITHUB_TOKEN ?? env.GH_TOKEN;
  if (!token) throw new ConfigError('usertwin issues needs a GitHub token in GITHUB_TOKEN (or GH_TOKEN) with permission to write issues, or use --dry-run.');
  const target: IssueTarget = { repository: args.repo, token, ...(env.GITHUB_API_URL ? { apiUrl: env.GITHUB_API_URL } : {}) };
  const fetchImpl = deps.fetch ?? fetch;
  const known = await existingFindingIds(target, args.label, fetchImpl);
  for (const draft of drafts) {
    if (known.has(draft.findingId)) {
      summary.skippedExisting.push(draft.findingId);
      continue;
    }
    const created = (await githubCall(target, fetchImpl, `${apiBase(target)}/issues`, {
      method: 'POST',
      body: JSON.stringify({ title: draft.title, body: draft.body, labels: draft.labels }),
    })) as { html_url?: string };
    summary.created.push({ findingId: draft.findingId, title: draft.title, severity: draft.severity, url: created.html_url ?? null });
  }
  return summary;
}

export function formatIssues(summary: IssuesSummary): string[] {
  const verb = summary.dryRun ? 'Would file' : 'Filed';
  const lines = [`${verb} ${String(summary.created.length)} issue(s) in ${summary.repository} (${String(summary.findings)} findings; ${String(summary.skippedExisting.length)} already filed, ${String(summary.skippedBelowSeverity)} below the severity threshold${summary.ignored > 0 ? `, ${String(summary.ignored)} ignored` : ''})`];
  for (const c of summary.created) lines.push(`  ${c.severity} ${c.title}${c.url ? ` - ${c.url}` : ''}`);
  return lines;
}
