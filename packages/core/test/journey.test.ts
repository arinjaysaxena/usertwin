import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Browser } from 'playwright';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  buildMessages,
  getPersona,
  launchChromium,
  loadTrajectory,
  openPersonaSession,
  runJourney,
  serveStatic,
  systemPrompt,
  trajectorySchema,
  type Action,
  type ChatMessage,
  type Llm,
  type Observation,
  type StaticServer,
} from '../src/index.js';

const APPS = fileURLToPath(new URL('../../../test/apps/', import.meta.url));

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
  dir = await mkdtemp(join(tmpdir(), 'usertwin-journey-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const say = (a: Record<string, unknown>): Action => ({ think_aloud: 'hmm', ...a }) as Action;

/** Replies from a script, finding controls by label like a literal user; records every prompt it saw. */
function scripted(decide: (controls: Map<string, number>, turn: number) => Action): { llm: Llm; system: string[] } {
  let turn = 0;
  const system: string[] = [];
  return {
    system,
    llm: {
      chat(messages: ChatMessage[]): Promise<string> {
        system.push(JSON.stringify(messages[0]?.content));
        const user = messages[1]?.content;
        const text = Array.isArray(user) ? user.map((p) => (p.type === 'text' ? p.text : '')).join('') : String(user);
        const controls = new Map<string, number>();
        for (const m of text.matchAll(/^\[(\d+)\] \w+ "([^"]*)"/gm)) controls.set(m[2] ?? '', Number(m[1]));
        return Promise.resolve(JSON.stringify(decide(controls, turn++)));
      },
    },
  };
}

const persona = getPersona('novice');

async function journey(tasks: string[], llm: Llm, proceed?: (index: number) => boolean) {
  const env = await openPersonaSession(browser, persona);
  try {
    return await runJourney({
      page: env.page,
      llm,
      persona,
      tasks,
      startUrl: `${server.url}/disabled-button/`,
      sessionsDir: dir,
      maxSteps: 10,
      ...(proceed ? { proceed } : {}),
    });
  } finally {
    await env.close();
  }
}

describe('runJourney', () => {
  it('carries the page and its state from one task into the next', async () => {
    const { llm, system } = scripted((c, turn) => {
      if (turn === 0) return say({ action: 'type', mark: c.get('Full name'), text: 'Ada Lovelace' });
      if (turn === 1) return say({ action: 'done', summary: 'Entered my name' });
      return say({ action: 'done', summary: 'Name is still there' });
    });
    const result = await journey(['Enter your name', 'Check your name is kept'], llm);
    expect(result.skipped).toEqual([]);
    expect(result.results.map((r) => r.trajectory.status)).toEqual(['done', 'done']);
    const [first, second] = result.results.map((r) => r.trajectory);
    expect(first?.journey).toEqual({ id: result.journeyId, position: 1, of: 2 });
    expect(second?.journey).toEqual({ id: result.journeyId, position: 2, of: 2 });
    expect(first?.startUrl).toBe(`${server.url}/disabled-button/`);
    // The second task did not reload the start page: the name typed earlier is still in the field.
    const nameField = second?.steps[0]?.marks.find((m) => m.name === 'Full name');
    expect(nameField?.state.value).toBe('Ada Lovelace');
    // The persona is told what it already did.
    expect(system[0]).not.toContain('carrying on');
    expect(system.at(-1)).toContain('1. Enter your name - done: Entered my name');
    expect(system.at(-1)).toContain('Your goal: Check your name is kept');
    // Every task is its own valid recorded session.
    const stored = await loadTrajectory(join(dir, `${second?.id ?? ''}.json`));
    expect(trajectorySchema.parse(stored).journey?.position).toBe(2);
  });

  it('stops at the first task that is not completed and reports the rest as skipped', async () => {
    const { llm } = scripted(() => say({ action: 'give_up', reason: 'stuck' }));
    const result = await journey(['a', 'b', 'c'], llm);
    expect(result.results.map((r) => r.trajectory.status)).toEqual(['gave_up']);
    expect(result.skipped).toEqual(['b', 'c']);
  });

  it('lets the caller decline later tasks, for a token budget', async () => {
    const { llm } = scripted(() => say({ action: 'done', summary: 'ok' }));
    const result = await journey(['a', 'b'], llm, (index) => index === 0);
    expect(result.results).toHaveLength(1);
    expect(result.skipped).toEqual(['b']);
  });

  it('rejects an empty chain', async () => {
    const { llm } = scripted(() => say({ action: 'done', summary: 'ok' }));
    await expect(journey([], llm)).rejects.toThrow(/at least one task/);
  });
});

describe('journey prompts', () => {
  const observation: Observation = {
    url: 'http://localhost/x',
    title: 'Page',
    screenshot: Buffer.from('png'),
    marks: [],
    aria: '',
    viewport: { width: 1280, height: 800 },
    scroll: { x: 0, y: 0, maxY: 0 },
    offscreen: 0,
  };

  it('says nothing about earlier tasks for a single task', () => {
    expect(systemPrompt(persona, 'buy')).not.toContain('carrying on');
  });

  it('lists earlier tasks and tells the persona not to repeat them', () => {
    const text = systemPrompt(persona, 'invite', [{ task: 'sign up', summary: '' }]);
    expect(text).toContain('1. sign up - done');
    expect(text).toContain('Do not repeat finished tasks');
    const messages = buildMessages({ persona, task: 'invite', observation, history: [], stepsLeft: 5, earlier: [{ task: 'sign up', summary: 'account made' }] });
    expect(JSON.stringify(messages[0]?.content)).toContain('sign up - done: account made');
    expect(JSON.stringify(messages[1]?.content)).toContain('You have just started this task.');
  });
});
