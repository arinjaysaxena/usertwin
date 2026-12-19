import { createHash } from 'node:crypto';
import type { Action } from '../actions.js';
import type { ExecutionOutcome } from '../browser/execute.js';
import type { Observation } from '../browser/observe.js';
import type { Effect } from '../effects/classify.js';
import type { StepInput } from './recorder.js';

/** Hash of what a user could see and do on the page: URL path, title and the marked controls. */
export function stateHash(observation: Pick<Observation, 'url' | 'title' | 'marks'>): string {
  const h = createHash('sha256');
  const url = new URL(observation.url);
  // The origin is left out on purpose: the same flow replayed against a preview deployment is the same state.
  h.update(`${url.pathname}${url.search}\n${observation.title}\n`);
  for (const m of observation.marks) {
    h.update(`${m.role}|${m.name}|${m.state.disabled === true ? 'd' : ''}${m.state.invalid === true ? 'i' : ''}|${m.selector}\n`);
  }
  return h.digest('hex').slice(0, 16);
}

export interface CaptureInput {
  observation: Observation;
  action: Action;
  outcome: ExecutionOutcome;
  effect?: Effect;
  startedAt: Date;
  durationMs: number;
}

/** Turn one observe -> act -> effect cycle into the shape the recorder stores. */
export function captureStep(input: CaptureInput): StepInput {
  const { observation, action, outcome, effect } = input;
  const point = outcome.ok && outcome.kind === 'interaction' ? outcome.point : undefined;
  const noFocusIndicator = outcome.ok && outcome.kind === 'interaction' && outcome.focusVisible === false;
  return {
    url: observation.url,
    title: observation.title,
    screenshot: observation.screenshot,
    viewport: observation.viewport,
    scrollY: observation.scroll.y,
    marks: observation.marks,
    action,
    outcome: { ok: outcome.ok, detail: outcome.detail, ...(point ? { point } : {}), ...(noFocusIndicator ? { noFocusIndicator } : {}) },
    ...(effect ? { effect } : {}),
    stateHash: stateHash(observation),
    startedAt: input.startedAt.toISOString(),
    durationMs: Math.max(0, Math.round(input.durationMs)),
  };
}
