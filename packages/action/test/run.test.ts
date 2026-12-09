import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ScriptedModel, serveStatic, type StaticServer } from '@usertwin/core';
import { COMMENT_MARKER, postStickyComment, readInputs, renderComment, runAction, type ActionInputs } from '../src/index.js';

const APPS = fileURLToPath(new URL('../../../test/apps/', import.meta.url));
const done = { action: 'done', summary: 'checked out', think_aloud: 'fine' } as const;
const giveUp = { action: 'give_up', reason: 'Continue does nothing', think_aloud: 'stuck' } as const;

let server: StaticServer;
let dir: string;
beforeAll(async () => {
  server = await serveStatic(APPS);
});
afterAll(async () => {
  await server.close();
});
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'usertwin-action-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

function inputs(overrides: Partial<ActionInputs> = {}): ActionInputs {
  return {
    ...readInputs({ INPUT_URL: `${server.url}/disabled-button/`, INPUT_TASK: 'Complete the checkout', INPUT_PERSONAS: 'novice,skimmer', 'INPUT_MAX-STEPS': '6' }),
    out: join(dir, 'out'),
    baseline: join(dir, 'baseline.json'),
    githubToken: 'tkn',
    ...overrides,
  };
}

interface Call {
  url: string;
  method: string;
  body?: string;
}
/** A fake GitHub API holding the comments of one pull request. */
function fakeGithub(existing: { id: number; body: string }[] = []) {
  const calls: Call[] = [];
  const comments = [...existing];
  const impl = (url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    calls.push({ url, method, ...(typeof init?.body === 'string' ? { body: init.body } : {}) });
    const json = (value: unknown) => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(value), text: () => Promise.resolve('') });
    if (method === 'GET') return json(comments);
    const body = (JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as { body: string }).body;
    if (method === 'PATCH') {
      const id = Number(url.split('/').pop());
      const c = comments.find((x) => x.id === id);
      if (c) c.body = body;
      return json(c);
    }
    comments.push({ id: 100 + comments.length, body });
    return json({});
  };
  return { calls, comments, impl };
}

async function eventEnv(): Promise<Record<string, string>> {
  const event = join(dir, 'event.json');
  await writeFile(event, JSON.stringify({ pull_request: { number: 7 } }));
  return { GITHUB_REPOSITORY: 'acme/shop', GITHUB_EVENT_PATH: event, GITHUB_EVENT_NAME: 'pull_request', GITHUB_OUTPUT: join(dir, 'output'), GITHUB_STEP_SUMMARY: join(dir, 'summary.md') };
}

describe('runAction', () => {
  it('without a baseline, records findings, comments and passes', async () => {
    const gh = fakeGithub();
    const env = await eventEnv();
    const result = await runAction(inputs(), env, { llm: () => new ScriptedModel([giveUp, giveUp]), fetch: gh.impl, log: () => undefined });
    expect(result.exitCode).toBe(0);
    expect(result.diff).toBeUndefined();
    expect(result.commented).toBe('created');
    expect(gh.comments).toHaveLength(1);
    expect(gh.comments[0]?.body).toContain(COMMENT_MARKER);
    expect(gh.comments[0]?.body).toContain('No baseline found');
    expect(gh.calls.find((c) => c.method === 'POST')?.url).toBe('https://api.github.com/repos/acme/shop/issues/7/comments');
    const saved = JSON.parse(await readFile(result.findingsFile, 'utf8')) as { sessions: { total: number } };
    expect(saved.sessions.total).toBe(2);
  });

  it('fails on a new HIGH finding against a clean baseline and updates its own comment', async () => {
    const env = await eventEnv();
    // Baseline: a run where everyone completes.
    const first = await runAction(inputs({ githubToken: undefined }), env, { llm: () => new ScriptedModel([done, done]), log: () => undefined });
    await writeFile(join(dir, 'baseline.json'), await readFile(first.findingsFile));

    const gh = fakeGithub([{ id: 5, body: `${COMMENT_MARKER}\nold run` }]);
    const result = await runAction(inputs(), env, { llm: () => new ScriptedModel([giveUp, giveUp]), fetch: gh.impl, log: () => undefined });
    expect(result.exitCode).toBe(1);
    expect(result.diff?.newHigh.length).toBeGreaterThan(0);
    expect(result.commented).toBe('updated');
    expect(gh.comments).toHaveLength(1);
    expect(gh.comments[0]?.body).toContain('new HIGH finding(s)');
    expect(gh.comments[0]?.body).toContain('this check fails');
    expect(gh.calls.map((c) => c.method)).toEqual(['GET', 'PATCH']);
    const output = await readFile(env.GITHUB_OUTPUT ?? '', 'utf8');
    expect(output).toContain('regression=true');
    expect(output).toMatch(/new-high=[1-9]/);
    expect(await readFile(env.GITHUB_STEP_SUMMARY ?? '', 'utf8')).toContain('usertwin UX check');
  });

  it('reports the regression but passes when fail-on-new-high is off', async () => {
    const env = await eventEnv();
    const first = await runAction(inputs({ githubToken: undefined }), env, { llm: () => new ScriptedModel([done, done]), log: () => undefined });
    await writeFile(join(dir, 'baseline.json'), await readFile(first.findingsFile));
    const result = await runAction(inputs({ failOnNewHigh: false, githubToken: undefined }), env, { llm: () => new ScriptedModel([giveUp, giveUp]), log: () => undefined });
    expect(result.diff?.regression).toBe(true);
    expect(result.exitCode).toBe(0);
    expect(result.commented).toBe('skipped');
    expect(result.comment).not.toContain('this check fails');
  });

  it('passes when nothing changed against the baseline', async () => {
    const env = await eventEnv();
    const first = await runAction(inputs({ githubToken: undefined }), env, { llm: () => new ScriptedModel([done, done]), log: () => undefined });
    await writeFile(join(dir, 'baseline.json'), await readFile(first.findingsFile));
    const result = await runAction(inputs({ githubToken: undefined }), env, { llm: () => new ScriptedModel([done, done]), log: () => undefined });
    expect(result.exitCode).toBe(0);
    expect(result.diff?.regression).toBe(false);
    expect(result.comment).toContain('No regression against the baseline');
  });

  it('refuses an invalid baseline file instead of passing silently', async () => {
    await writeFile(join(dir, 'baseline.json'), '{"nope":true}');
    await expect(runAction(inputs({ githubToken: undefined }), {}, { llm: () => new ScriptedModel([done, done]), log: () => undefined })).rejects.toThrow(/not a version 1 findings file/);
  });

  it('skips the comment outside a pull request', async () => {
    const event = join(dir, 'push.json');
    await writeFile(event, JSON.stringify({ ref: 'refs/heads/main' }));
    const result = await runAction(inputs(), { GITHUB_REPOSITORY: 'acme/shop', GITHUB_EVENT_PATH: event, GITHUB_EVENT_NAME: 'push' }, { llm: () => new ScriptedModel([done, done]), log: () => undefined });
    expect(result.commented).toBe('skipped');
  });
});

describe('postStickyComment', () => {
  const target = { repository: 'acme/shop', issueNumber: 3, token: 't', apiUrl: 'https://ghe.example/api/v3/' };

  it('uses the configured API URL and sends the token', async () => {
    let auth = '';
    const impl = (url: string, init?: RequestInit) => {
      auth = String((init?.headers as Record<string, string>).authorization);
      return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(url.includes('?') ? [] : {}), text: () => Promise.resolve('') });
    };
    expect(await postStickyComment(target, 'hi', impl)).toBe('created');
    expect(auth).toBe('Bearer t');
  });

  it('finds its comment on a later page', async () => {
    const filler = Array.from({ length: 100 }, (_, i) => ({ id: i + 1, body: 'x' }));
    const calls: string[] = [];
    const impl = (url: string, init?: RequestInit) => {
      calls.push(`${init?.method ?? 'GET'} ${url}`);
      const page2 = url.includes('page=2');
      const data = init?.method ? {} : page2 ? [{ id: 900, body: COMMENT_MARKER }] : filler;
      return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(data), text: () => Promise.resolve('') });
    };
    expect(await postStickyComment(target, 'hi', impl)).toBe('updated');
    expect(calls.at(-1)).toContain('PATCH https://ghe.example/api/v3/repos/acme/shop/issues/comments/900');
  });

  it('reports API failures with the status', async () => {
    const impl = () => Promise.resolve({ ok: false, status: 403, json: () => Promise.resolve({}), text: () => Promise.resolve('Resource not accessible') });
    await expect(postStickyComment(target, 'hi', impl)).rejects.toThrow(/failed \(403\): Resource not accessible/);
  });
});

describe('renderComment', () => {
  it('escapes table cells', () => {
    const body = renderComment({
      url: 'http://x',
      task: 't',
      baselinePath: 'b.json',
      failOnNewHigh: true,
      diff: undefined,
      report: {
        version: 1,
        sessions: { total: 1, completed: 0 },
        findings: [
          {
            id: 'a',
            title: 'button "A|B" on /x: clicks did nothing',
            severity: 'HIGH',
            score: 4,
            fingerprint: { role: 'button', name: 'a|b', selector: '', urlPattern: '/x' },
            signalKinds: ['dead_click'],
            sessionsAffected: 1,
            sessionsTotal: 1,
            sessionsFailed: 1,
            personas: ['novice'],
          },
        ],
      },
    });
    expect(body).toContain('A\\|B');
  });
});
