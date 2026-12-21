import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Browser } from 'playwright';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  LlmError,
  SessionRecorder,
  getPersona,
  launchChromium,
  loadTrajectory,
  openPersonaSession,
  runSession,
  serveStatic,
  ScriptedModel,
  type Action,
  type ChatMessage,
  type Llm,
  type Persona,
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
  dir = await mkdtemp(join(tmpdir(), 'usertwin-session-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const say = (a: Record<string, unknown>): Action => ({ think_aloud: 'hmm', ...a }) as Action;

/** A deterministic policy that finds controls by their label in the prompt, like a very literal user. */
function policy(decide: (controls: Map<string, number>, turn: number) => Action): Llm {
  let turn = 0;
  return {
    chat(messages: ChatMessage[]): Promise<string> {
      const user = messages[1]?.content;
      const text = Array.isArray(user) ? user.map((p) => (p.type === 'text' ? p.text : '')).join('') : String(user);
      const controls = new Map<string, number>();
      for (const m of text.matchAll(/^\[(\d+)\] \w+ "([^"]*)"/gm)) controls.set(m[2] ?? '', Number(m[1]));
      return Promise.resolve(JSON.stringify(decide(controls, turn++)));
    },
  };
}

async function run(app: string, llm: Llm, persona: Persona = getPersona('novice'), maxSteps = 12) {
  const env = await openPersonaSession(browser, persona);
  try {
    const recorder = await SessionRecorder.start(dir, { task: 'Complete the checkout', startUrl: `${server.url}/${app}/`, persona: persona.id });
    return await runSession({ page: env.page, llm, persona, task: 'Complete the checkout', startUrl: `${server.url}/${app}/`, recorder, maxSteps });
  } finally {
    await env.close();
  }
}

describe('runSession', () => {
  it('completes the disabled-button flow when the user finds the checkbox', async () => {
    const llm = policy((c, turn) => {
      const steps: Action[] = [
        say({ action: 'type', mark: c.get('Full name'), text: 'Ada Lovelace' }),
        say({ action: 'click', mark: c.get('I accept the terms') ?? c.get('') }),
        say({ action: 'click', mark: c.get('Continue') }),
        say({ action: 'done', summary: 'Order placed' }),
      ];
      return steps[turn] ?? say({ action: 'give_up', reason: 'script ended' });
    });
    const { trajectory, signals } = await run('disabled-button', llm);
    expect(trajectory.status).toBe('done');
    expect(trajectory.endReason).toBe('Order placed');
    expect(trajectory.steps.map((s) => s.action.action)).toEqual(['type', 'click', 'click', 'done']);
    expect(trajectory.steps[0]?.effect?.kind).toBe('input');
    expect(trajectory.steps[2]?.effect?.kind).not.toBe('none');
    expect(signals.filter((s) => s.kind === 'dead_click')).toHaveLength(0);
    const onDisk = await loadTrajectory(join(dir, `${trajectory.id}.json`));
    expect(onDisk.status).toBe('done');
  });

  it('runs a keyboard-only persona through the same flow with Tab and key presses', async () => {
    const llm = policy((c, turn) => {
      const steps: Action[] = [
        say({ action: 'type', mark: c.get('Full name'), text: 'Ada Lovelace' }),
        say({ action: 'click', mark: c.get('I accept the terms') ?? c.get('') }),
        say({ action: 'click', mark: c.get('Continue') }),
        say({ action: 'done', summary: 'Order placed' }),
      ];
      return steps[turn] ?? say({ action: 'give_up', reason: 'script ended' });
    });
    const persona: Persona = { ...getPersona('novice'), id: 'typist', preferences: { keyboardOnly: true } };
    const { trajectory } = await run('disabled-button', llm, persona);
    expect(trajectory.status).toBe('done');
    const details = trajectory.steps.map((s) => s.outcome.detail);
    expect(details[1]).toMatch(/^pressed a key on \[\d+\] after 3 Tab presses$/);
    expect(trajectory.steps.every((s) => s.outcome.point === undefined)).toBe(true);
  });

  it('turns clicking a disabled button into disabled clicks, a rage burst and a give-up', async () => {
    const llm = policy((c, turn) =>
      turn < 3 ? say({ action: 'click', mark: c.get('Continue') }) : say({ action: 'give_up', reason: 'the button does nothing' }),
    );
    const { trajectory, signals } = await run('disabled-button', llm);
    expect(trajectory.status).toBe('gave_up');
    const kinds = new Set(signals.map((s) => s.kind));
    expect(kinds).toContain('disabled_click');
    expect(kinds).not.toContain('dead_click');
    expect(kinds).toContain('rage_click');
    expect(kinds).toContain('give_up');
    expect(trajectory.steps.slice(0, 3).every((s) => s.effect?.kind === 'none')).toBe(true);
  });

  it('ends as budget when the persona runs out of patience', async () => {
    const llm = policy(() => say({ action: 'wait' }));
    const persona: Persona = { ...getPersona('novice'), patience: 2 };
    const { trajectory, signals } = await run('disabled-button', llm, persona);
    expect(trajectory.status).toBe('budget');
    expect(trajectory.steps).toHaveLength(2);
    expect(signals.map((s) => s.kind)).toContain('give_up');
  });

  it('honours the smaller of maxSteps and patience', async () => {
    const llm = policy(() => say({ action: 'wait' }));
    const { trajectory } = await run('disabled-button', llm, getPersona('novice'), 1);
    expect(trajectory.steps).toHaveLength(1);
    expect(trajectory.status).toBe('budget');
  });

  it('records an agent error, never a silent skip, when the model keeps replying with junk', async () => {
    const model = new ScriptedModel([{ raw: 'I think I will click it' }, { raw: 'still no JSON' }]);
    const { trajectory } = await run('disabled-button', model);
    expect(trajectory.status).toBe('agent_error');
    expect(trajectory.endReason).toMatch(/invalid after retry/);
    expect(trajectory.steps).toHaveLength(0);
    expect(model.requests).toHaveLength(2);
  });

  it('records an invalid action as a failed step the model sees next turn', async () => {
    let secondPrompt = '';
    const llm: Llm = {
      chat(messages) {
        const user = messages[1]?.content;
        const text = Array.isArray(user) ? user.map((p) => (p.type === 'text' ? p.text : '')).join('') : '';
        if (text.includes('What you have done so far')) {
          secondPrompt = text;
          return Promise.resolve(JSON.stringify(say({ action: 'give_up', reason: 'confused' })));
        }
        return Promise.resolve(JSON.stringify(say({ action: 'click', mark: 99 })));
      },
    };
    const { trajectory } = await run('disabled-button', llm);
    expect(trajectory.steps[0]?.outcome.ok).toBe(false);
    expect(secondPrompt).toContain('could not be done');
    expect(trajectory.status).toBe('gave_up');
  });

  it('records an unreachable model (LlmError) as an agent error', async () => {
    const llm: Llm = { chat: () => Promise.reject(new LlmError('model endpoint unreachable')) };
    const { trajectory } = await run('disabled-button', llm);
    expect(trajectory.status).toBe('agent_error');
    expect(trajectory.endReason).toBe('model endpoint unreachable');
  });

  it('rethrows unexpected failures but still leaves a finished trajectory on disk', async () => {
    const llm: Llm = { chat: () => Promise.reject(new TypeError('boom')) };
    await expect(run('disabled-button', llm)).rejects.toThrow('boom');
    const files = await loadTrajectoryIds();
    expect(files).toHaveLength(1);
    const saved = await loadTrajectory(join(dir, files[0] ?? 'missing.json'));
    expect(saved.status).toBe('agent_error');
    expect(saved.endReason).toBe('boom');
  });
});

async function loadTrajectoryIds(): Promise<string[]> {
  const { readdir } = await import('node:fs/promises');
  return (await readdir(dir)).filter((f) => f.endsWith('.json'));
}

describe('runSession accessibility audit', () => {
  it('stores one axe-core result per visited page, with the contrast flaw on the low-contrast app', async () => {
    const llm = policy((_c, turn) => (turn < 2 ? say({ action: 'wait' }) : say({ action: 'give_up', reason: 'cannot read the hint' })));
    const { trajectory } = await run('low-contrast', llm, getPersona('low-vision'));
    expect(trajectory.a11y).toHaveLength(1);
    const audit = trajectory.a11y?.[0];
    expect(audit?.error).toBeUndefined();
    const contrast = audit?.violations.find((v) => v.ruleId === 'color-contrast');
    expect(contrast?.nodes.map((n) => n.selector)).toContain('#help');
    const onDisk = await loadTrajectory(join(dir, `${trajectory.id}.json`));
    expect(onDisk.a11y).toEqual(trajectory.a11y);
  });

  it('reports a page that is not served as an error entry instead of failing the session', async () => {
    const llm = policy(() => say({ action: 'give_up', reason: 'blank page' }));
    const env = await openPersonaSession(browser, getPersona('novice'));
    try {
      const recorder = await SessionRecorder.start(dir, { task: 't', startUrl: 'about:blank', persona: 'novice' });
      const { trajectory } = await runSession({ page: env.page, llm, persona: getPersona('novice'), task: 't', startUrl: 'about:blank', recorder, maxSteps: 3 });
      expect(trajectory.a11y).toHaveLength(1);
      expect(trajectory.status).toBe('gave_up');
    } finally {
      await env.close();
    }
  });
});
