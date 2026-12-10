import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ScriptedModel, serveStatic, type StaticServer } from '@usertwin/core';
import { main, parseCli, type FetchLike } from '../src/index.js';

const APPS = fileURLToPath(new URL('../../../test/apps/', import.meta.url));
const giveUp = { action: 'give_up', reason: 'nothing works', think_aloud: 'I am lost' } as const;

let server: StaticServer;
let root: string;
let sessions: string;
beforeAll(async () => {
  server = await serveStatic(APPS);
});
afterAll(async () => {
  await server.close();
});
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'usertwin-issues-'));
  sessions = join(root, 'sessions');
  await mkdir(sessions);
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

function capture(env: Record<string, string> = {}) {
  const out: string[] = [];
  const err: string[] = [];
  return { out, err, io: { out: (l: string) => out.push(l), err: (l: string) => err.push(l), env } };
}

async function record(): Promise<void> {
  const c = capture();
  const code = await main(['run', `${server.url}/disabled-button/`, '--task', 'Complete the checkout', '--personas', 'novice,skimmer', '--out', sessions], {
    ...c.io,
    deps: { llm: () => new ScriptedModel([giveUp, giveUp]) },
  });
  expect(code).toBe(1);
}

interface Call {
  method: string;
  url: string;
  body: { title: string; body: string; labels: string[] } | undefined;
}

/** A tiny GitHub: lists the issues created so far and records every call. */
function fakeGithub(seed: { body: string; pull_request?: unknown }[] = [], failCreateWith?: number) {
  const calls: Call[] = [];
  const issues = [...seed];
  const fetchImpl: FetchLike = (url, init) => {
    const method = init?.method ?? 'GET';
    const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as Call['body']) : undefined;
    calls.push({ method, url, body });
    const reply = (status: number, json: unknown) => Promise.resolve({ ok: status < 400, status, json: () => Promise.resolve(json), text: () => Promise.resolve(JSON.stringify(json)) });
    if (method === 'POST') {
      if (failCreateWith) return reply(failCreateWith, { message: 'nope' });
      issues.push({ body: body?.body ?? '' });
      return reply(201, { html_url: `https://github.test/o/r/issues/${String(issues.length)}` });
    }
    return reply(200, issues);
  };
  return { calls, fetchImpl };
}

describe('usertwin issues', () => {
  it('rejects bad arguments', () => {
    expect(() => parseCli(['issues'])).toThrow('--repo');
    expect(() => parseCli(['issues', '--repo', 'a/b', '--min-severity', 'urgent'])).toThrow('--min-severity');
    expect(() => parseCli(['issues', '--repo', 'a/b', '--screenshot-base-url', 'ftp://x'])).toThrow('--screenshot-base-url');
    expect(() => parseCli(['issues', '--repo', 'a/b', 'extra'])).toThrow('positional');
  });

  it('dry run lists what it would file without a token or network', async () => {
    await record();
    const c = capture();
    const code = await main(['issues', '--repo', 'o/r', '--sessions', sessions, '--min-severity', 'LOW', '--dry-run', '--json'], c.io);
    expect(code).toBe(0);
    const summary = JSON.parse(c.out.join('\n')) as { dryRun: boolean; created: { title: string; url: string | null }[] };
    expect(summary.dryRun).toBe(true);
    expect(summary.created.length).toBeGreaterThan(0);
    expect(summary.created.every((i) => i.title.startsWith('[usertwin] ') && i.url === null)).toBe(true);
  });

  it('files one issue per finding with evidence and image links, and never files one twice', async () => {
    await record();
    const gh = fakeGithub();
    const base = 'https://example.test/runs/1';
    const argv = ['issues', '--repo', 'o/r', '--sessions', sessions, '--min-severity', 'LOW', '--screenshot-base-url', `${base}/`, '--json'];
    const first = capture({ GITHUB_TOKEN: 't0k' });
    expect(await main(argv, { ...first.io, deps: { fetch: gh.fetchImpl } })).toBe(0);
    const created = gh.calls.filter((c) => c.method === 'POST');
    expect(created.length).toBeGreaterThan(0);
    const issue = created[0]?.body;
    expect(issue?.labels).toEqual(['usertwin']);
    expect(issue?.body).toMatch(/<!-- usertwin:finding:[0-9a-z]+ -->/);
    expect(issue?.body).toContain('## Evidence');
    expect(issue?.body).toContain(`![step`);
    expect(issue?.body).toContain(`(${base}/`);
    expect(created[0]?.url).toBe('https://api.github.com/repos/o/r/issues');

    const second = capture({ GITHUB_TOKEN: 't0k' });
    expect(await main(argv, { ...second.io, deps: { fetch: gh.fetchImpl } })).toBe(0);
    expect(gh.calls.filter((c) => c.method === 'POST')).toHaveLength(created.length);
    const summary = JSON.parse(second.out.join('\n')) as { created: unknown[]; skippedExisting: string[] };
    expect(summary.created).toEqual([]);
    expect(summary.skippedExisting).toHaveLength(created.length);
  });

  it('names screenshot files when no base url is given', async () => {
    await record();
    const gh = fakeGithub();
    const c = capture({ GITHUB_TOKEN: 't' });
    await main(['issues', '--repo', 'o/r', '--sessions', sessions, '--min-severity', 'LOW'], { ...c.io, deps: { fetch: gh.fetchImpl } });
    const body = gh.calls.find((x) => x.method === 'POST')?.body?.body ?? '';
    expect(body).toContain('screenshot: `');
    expect(body).not.toContain('![');
  });

  it('exits 2 without a token and explains API failures', async () => {
    await record();
    let c = capture();
    expect(await main(['issues', '--repo', 'o/r', '--sessions', sessions, '--min-severity', 'LOW'], c.io)).toBe(2);
    expect(c.err.join('\n')).toContain('GITHUB_TOKEN');
    c = capture({ GITHUB_TOKEN: 't' });
    const gh = fakeGithub([], 403);
    expect(await main(['issues', '--repo', 'o/r', '--sessions', sessions, '--min-severity', 'LOW'], { ...c.io, deps: { fetch: gh.fetchImpl } })).toBe(2);
    expect(c.err.join('\n')).toContain('403');
  });
});
