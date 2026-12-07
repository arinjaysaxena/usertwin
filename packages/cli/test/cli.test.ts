import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { LlmError, ScriptedModel, loadSessions, serveStatic, type ChatMessage, type Llm, type StaticServer } from '@usertwin/core';
import { main } from '../src/index.js';

const APPS = fileURLToPath(new URL('../../../test/apps/', import.meta.url));

let server: StaticServer;
let dir: string;
beforeAll(async () => {
  server = await serveStatic(APPS);
});
afterAll(async () => {
  await server.close();
});
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'usertwin-cli-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

function capture() {
  const out: string[] = [];
  const err: string[] = [];
  return { out, err, io: { out: (l: string) => out.push(l), err: (l: string) => err.push(l), env: {} as Record<string, string> } };
}

const giveUp = { action: 'give_up', reason: 'nothing works', think_aloud: 'I am lost' } as const;

describe('usertwin CLI', () => {
  it('prints usage and exits 0 for help', async () => {
    const c = capture();
    expect(await main(['help'], c.io)).toBe(0);
    expect(c.out.join('\n')).toContain('usertwin run <url>');
  });

  it('lists every built-in persona', async () => {
    const c = capture();
    expect(await main(['personas'], c.io)).toBe(0);
    for (const id of ['novice', 'skimmer', 'low-vision', 'mobile-impatient']) expect(c.out.join('\n')).toContain(id);
  });

  it('exits 2 with a clear message for usage errors', async () => {
    const c = capture();
    expect(await main(['run', 'http://x.test'], c.io)).toBe(2);
    expect(c.err.join('\n')).toContain('--task is required');
    expect(c.out).toHaveLength(0);
  });

  it('runs sessions end to end, records trajectories and exits 1 when the user gives up', async () => {
    const c = capture();
    const code = await main(
      ['run', `${server.url}/disabled-button/`, '--task', 'Complete the checkout', '--personas', 'novice,skimmer', '--out', dir],
      { ...c.io, deps: { llm: () => new ScriptedModel([giveUp, giveUp]) } },
    );
    expect(code).toBe(1);
    const text = c.out.join('\n');
    expect(text).toContain('2 sessions · 0 completed · 2 gave up');
    expect(text).toContain('[1/2] novice starting');
    const sessions = await loadSessions(dir);
    expect(sessions.map((s) => s.persona).sort()).toEqual(['novice', 'skimmer']);
    expect(sessions.every((s) => s.status === 'gave_up' && s.steps.length === 1)).toBe(true);
  });

  it('exits 0 when every session completes the task', async () => {
    const c = capture();
    const done = { action: 'done', summary: 'already there', think_aloud: 'looks fine' } as const;
    const code = await main(['run', `${server.url}/disabled-button/`, '--task', 't', '--out', dir], {
      ...c.io,
      deps: { llm: () => new ScriptedModel([done]) },
    });
    expect(code).toBe(0);
    expect(c.out.join('\n')).toContain('1 sessions · 1 completed');
  });

  it('emits machine-readable JSON with progress on stderr', async () => {
    const c = capture();
    const code = await main(['run', `${server.url}/disabled-button/`, '--task', 't', '--out', dir, '--json'], {
      ...c.io,
      deps: { llm: () => new ScriptedModel([giveUp]) },
    });
    expect(code).toBe(1);
    const summary = JSON.parse(c.out.join('\n')) as { sessions: { status: string; signals: Record<string, number> }[]; exitCode: number };
    expect(summary.exitCode).toBe(1);
    expect(summary.sessions[0]).toMatchObject({ status: 'gave_up', signals: { give_up: 1 } });
    expect(c.err.join('\n')).toContain('novice starting');
  });

  it('respects --max-sessions and says what it skipped', async () => {
    const c = capture();
    await main(['run', `${server.url}/disabled-button/`, '--task', 't', '--out', dir, '--runs', '3', '--max-sessions', '1'], {
      ...c.io,
      deps: { llm: () => new ScriptedModel([giveUp]) },
    });
    expect(c.out.join('\n')).toContain('skipping 2 planned session(s)');
    expect((await readdir(dir)).filter((f) => f.endsWith('.json'))).toHaveLength(1);
  });

  it('counts an unreachable model as a recorded agent error with exit code 1', async () => {
    const c = capture();
    const llm: Llm = { chat: (_m: ChatMessage[]) => Promise.reject(new LlmError('model endpoint unreachable')) };
    const code = await main(['run', `${server.url}/disabled-button/`, '--task', 't', '--out', dir], { ...c.io, deps: { llm: () => llm } });
    expect(code).toBe(1);
    expect(c.out.join('\n')).toContain('1 agent errors');
    expect(c.out.join('\n')).toContain('model endpoint unreachable');
  });

  it('rejects an invalid USERTWIN_MAX_STEPS with exit code 2', async () => {
    const c = capture();
    c.io.env.USERTWIN_MAX_STEPS = 'abc';
    expect(await main(['run', `${server.url}/disabled-button/`, '--task', 't', '--out', dir], c.io)).toBe(2);
    expect(c.err.join('\n')).toContain('maxSteps must be a positive integer');
  });
});
