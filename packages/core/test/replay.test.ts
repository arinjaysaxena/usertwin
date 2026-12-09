import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Browser } from 'playwright';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  SessionRecorder,
  findRecordedControl,
  getPersona,
  launchChromium,
  openPersonaSession,
  rebaseUrl,
  replaySession,
  runSession,
  serveStatic,
  type Action,
  type ChatMessage,
  type Llm,
  type MarkedElement,
  type StaticServer,
  type Trajectory,
} from '../src/index.js';

const APPS = fileURLToPath(new URL('../../../test/apps/', import.meta.url));
const say = (a: Record<string, unknown>): Action => ({ think_aloud: 'ok', ...a }) as Action;

let server: StaticServer;
let browser: Browser;
let dir: string;
beforeAll(async () => {
  server = await serveStatic(APPS);
  browser = await launchChromium();
});
afterAll(async () => {
  await browser.close();
  await server.close();
});
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'usertwin-replay-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

/** Fills the late-password form by label, like a literal user. */
function formFiller(): Llm {
  let turn = 0;
  return {
    chat(messages: ChatMessage[]): Promise<string> {
      const user = messages[1]?.content;
      const text = Array.isArray(user) ? user.map((p) => (p.type === 'text' ? p.text : '')).join('') : String(user);
      const c = new Map<string, number>();
      for (const m of text.matchAll(/^\[(\d+)\] \w+ "([^"]*)"/gm)) c.set(m[2] ?? '', Number(m[1]));
      const steps: Action[] = [
        say({ action: 'type', mark: c.get('Email'), text: 'ada@example.com' }),
        say({ action: 'type', mark: c.get('Password'), text: 'hunter2' }),
        say({ action: 'click', mark: c.get('Create account') }),
        say({ action: 'give_up', reason: 'password rejected' }),
      ];
      return Promise.resolve(JSON.stringify(steps[turn++]));
    },
  };
}

async function record(base: string): Promise<Trajectory> {
  const persona = getPersona('novice');
  const env = await openPersonaSession(browser, persona);
  try {
    const startUrl = `${base}/late-password/`;
    const recorder = await SessionRecorder.start(dir, { task: 'Sign up', startUrl, persona: persona.id, id: 'recorded' });
    return (await runSession({ page: env.page, llm: formFiller(), persona, task: 'Sign up', startUrl, recorder, maxSteps: 8 })).trajectory;
  } finally {
    await env.close();
  }
}

async function replay(source: Trajectory, baseUrl?: string) {
  const persona = getPersona(source.persona);
  const env = await openPersonaSession(browser, persona);
  try {
    const recorder = await SessionRecorder.start(dir, { task: source.task, startUrl: source.startUrl, persona: persona.id, id: 'replayed' });
    return await replaySession({ page: env.page, persona, source, recorder, ...(baseUrl ? { baseUrl } : {}) });
  } finally {
    await env.close();
  }
}

describe('replaySession', () => {
  it('reproduces a recorded session state by state without a model', async () => {
    const source = await record(server.url);
    expect(source.status).toBe('gave_up');
    const result = await replay(source);
    expect(result.reproduced).toBe(true);
    expect(result.steps.map((s) => s.stateMatch)).toEqual([true, true, true, true]);
    expect(result.steps.map((s) => s.expectedState)).toEqual(result.steps.map((s) => s.actualState));
    expect(result.trajectory.status).toBe('gave_up');
    expect(result.trajectory.endReason).toBe('password rejected');
    expect(result.trajectory.steps.map((s) => s.stateHash)).toEqual(source.steps.map((s) => s.stateHash));
    expect(result.trajectory.steps.map((s) => s.effect?.kind)).toEqual(source.steps.map((s) => s.effect?.kind));
  });

  it('replays against another origin (a preview deployment)', async () => {
    const source = await record(server.url);
    const other = await serveStatic(APPS);
    try {
      const result = await replay(source, other.url);
      expect(result.reproduced).toBe(true);
      expect(result.trajectory.startUrl).toBe(source.startUrl);
    } finally {
      await other.close();
    }
  });

  it('stops and says where when the page no longer matches the recording', async () => {
    const source = await record(server.url);
    const changed = await mkdtemp(join(tmpdir(), 'usertwin-changed-'));
    try {
      await cp(join(APPS, 'late-password'), join(changed, 'late-password'), { recursive: true });
      const file = join(changed, 'late-password', 'index.html');
      await writeFile(file, (await readFile(file, 'utf8')).replace('Create account', 'Join now'));
      const other = await serveStatic(changed);
      try {
        const result = await replay(source, other.url);
        expect(result.reproduced).toBe(false);
        expect(result.divergedAt).toBe(0);
        expect(result.reason).toMatch(/not in the recorded state/);
        expect(result.trajectory.status).toBe('agent_error');
      } finally {
        await other.close();
      }
    } finally {
      await rm(changed, { recursive: true, force: true });
    }
  });
});

describe('rebaseUrl', () => {
  it('swaps the origin and keeps path, query and fragment', () => {
    expect(rebaseUrl('http://127.0.0.1:4000/app/?a=1#x', 'https://pr-12.example.dev')).toBe('https://pr-12.example.dev/app/?a=1#x');
  });
  it('keeps a path prefix of the new base', () => {
    expect(rebaseUrl('http://localhost/app/', 'https://example.dev/pr-12/')).toBe('https://example.dev/pr-12/app/');
  });
  it('leaves the url alone without a base', () => {
    expect(rebaseUrl('http://localhost/app/', undefined)).toBe('http://localhost/app/');
  });
});

describe('findRecordedControl', () => {
  const mark = (n: number, role: string, name: string, selector: string): MarkedElement =>
    ({ mark: n, tag: 'button', role, name, state: {}, box: { x: 0, y: 0, w: 1, h: 1 }, selector });

  it('prefers the matching selector', () => {
    const found = findRecordedControl({ role: 'button', name: 'Go', selector: '#go' }, [mark(0, 'button', 'Other', '#x'), mark(1, 'button', 'Renamed', '#go')]);
    expect(found).toMatchObject({ by: 'selector', mark: { mark: 1 } });
  });
  it('falls back to role and name when the selector changed', () => {
    const found = findRecordedControl({ role: 'button', name: 'Cart (3)', selector: '#old' }, [mark(4, 'button', 'Cart (5)', '#new')]);
    expect(found).toMatchObject({ by: 'name', mark: { mark: 4 } });
  });
  it('gives up on ambiguity rather than guessing', () => {
    const found = findRecordedControl({ role: 'button', name: 'Buy', selector: '#old' }, [mark(0, 'button', 'Buy', '#a'), mark(1, 'button', 'Buy', '#b')]);
    expect(found).toBeUndefined();
  });
  it('returns nothing when the control is gone', () => {
    expect(findRecordedControl({ role: 'link', name: 'Help', selector: '#h' }, [mark(0, 'button', 'Buy', '#a')])).toBeUndefined();
  });
});
