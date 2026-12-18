import { describe, expect, it } from 'vitest';
import { buildMessages, type ChatMessage, getPersona, HISTORY_WINDOW, systemPrompt, type Observation, type TrajectoryStep } from '../src/index.js';

const observation: Observation = {
  url: 'http://localhost/x',
  title: 'Checkout',
  screenshot: Buffer.from('png'),
  marks: [
    { mark: 0, tag: 'button', role: 'button', name: 'Continue', state: { disabled: true }, box: { x: 0, y: 0, w: 1, h: 1 }, selector: '#c' },
  ],
  aria: '- button "Continue"',
  viewport: { width: 1280, height: 800 },
  scroll: { x: 0, y: 100, maxY: 900 },
  offscreen: 2,
};

function step(index: number, over: Partial<TrajectoryStep> = {}): TrajectoryStep {
  return {
    index,
    url: observation.url,
    title: 'Checkout',
    screenshot: `s/${String(index)}.png`,
    viewport: observation.viewport,
    scrollY: 0,
    marks: [],
    action: { action: 'click', mark: 0, think_aloud: `try ${String(index)}` },
    outcome: { ok: true, detail: 'clicked [0]' },
    effect: { kind: 'none', evidence: {} as never, messages: [] },
    stateHash: 'h',
    startedAt: '2026-12-07T00:00:00.000Z',
    durationMs: 10,
    ...over,
  };
}

const persona = getPersona('novice');
function userMessage(messages: ChatMessage[]): ChatMessage {
  const m = messages[1];
  if (!m) throw new Error('no user message');
  return m;
}
const textOf = (m: ReturnType<typeof buildMessages>[1]): string => {
  const parts = m.content;
  if (typeof parts === 'string') return parts;
  return parts.map((p) => (p.type === 'text' ? p.text : '')).join('');
};

describe('systemPrompt', () => {
  it('states the goal, the persona traits and every action shape', () => {
    const p = systemPrompt(persona, 'Invite a teammate');
    expect(p).toContain('Your goal: Invite a teammate');
    for (const t of persona.traits) expect(p).toContain(t);
    for (const a of ['click', 'type', 'select', 'scroll', 'back', 'wait', 'done', 'give_up']) expect(p).toContain(`"action":"${a}"`);
  });

  it('adapts to reading style and tech literacy', () => {
    expect(systemPrompt(getPersona('skimmer'), 't')).toContain('skim');
    expect(systemPrompt({ ...persona, readingStyle: 'reads-everything' }, 't')).toContain('read everything');
    expect(systemPrompt({ ...persona, techLiteracy: 'low' }, 't')).toContain('literally');
  });

  it('tells a zoomed-in persona that the page looks larger, and says nothing at 100 %', () => {
    expect(systemPrompt({ ...persona, preferences: { zoom: 2 } }, 't')).toContain('zoomed to 200%');
    expect(systemPrompt({ ...persona, preferences: { zoom: 1 } }, 't')).not.toContain('zoomed');
    expect(systemPrompt(persona, 't')).not.toContain('zoomed');
  });

  it('tells a keyboard-only persona that only Tab-reachable controls count', () => {
    expect(systemPrompt({ ...persona, preferences: { keyboardOnly: true } }, 't')).toContain('Tab key');
    expect(systemPrompt({ ...persona, preferences: { keyboardOnly: false } }, 't')).not.toContain('Tab key');
    expect(systemPrompt(persona, 't')).not.toContain('Tab key');
  });
});

describe('buildMessages', () => {
  it('sends the marks, aria snapshot, scroll position and a screenshot', () => {
    const messages = buildMessages({ persona, task: 't', observation, history: [], stepsLeft: 1 });
    const system = messages[0];
    const user = userMessage(messages);
    expect(system?.role).toBe('system');
    const text = textOf(user);
    expect(text).toContain('first look');
    expect(text).toContain('[0] button "Continue" (disabled)');
    expect(text).toContain('- button "Continue"');
    expect(text).toContain('scrolled 100px of 900px');
    expect(text).toContain('2 more controls are off screen');
    expect(text).toContain('1 step left');
    const image = (user.content as { type: string; image_url?: { url: string } }[]).find((p) => p.type === 'image_url');
    expect(image?.image_url?.url).toBe(`data:image/png;base64,${Buffer.from('png').toString('base64')}`);
  });

  it('replays only the most recent steps and states what each did', () => {
    const history = Array.from({ length: HISTORY_WINDOW + 3 }, (_, i) => step(i));
    const text = textOf(userMessage(buildMessages({ persona, task: 't', observation, history, stepsLeft: 5 })));
    expect(text).not.toContain('try 0"');
    expect(text).toContain(`try ${String(HISTORY_WINDOW + 2)}`);
    expect(text).toContain('nothing visibly happened');
  });

  it('reports failed actions and validation messages seen after an action', () => {
    const failed = step(0, { outcome: { ok: false, detail: 'element [0] is not visible' }, effect: undefined as never });
    const validated = step(1, {
      effect: {
        kind: 'validation',
        evidence: { newMessages: ['Password too short'] } as never,
        messages: ['Password too short'],
      },
    });
    const text = textOf(userMessage(buildMessages({ persona, task: 't', observation, history: [failed, validated], stepsLeft: 3 })));
    expect(text).toContain('could not be done: element [0] is not visible');
    expect(text).toContain('effect: validation ("Password too short")');
  });

  it('handles a page with no scroll and no controls', () => {
    const empty = { ...observation, marks: [], scroll: { x: 0, y: 0, maxY: 0 }, offscreen: 0 };
    const text = textOf(userMessage(buildMessages({ persona, task: 't', observation: empty, history: [], stepsLeft: 2 })));
    expect(text).toContain('(none visible)');
    expect(text).toContain('does not scroll');
    expect(text).not.toContain('off screen');
  });
});
