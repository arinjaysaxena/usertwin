import type { Page } from 'playwright';
import { auditPage } from '../a11y/axe.js';
import { askForAction, type Action } from '../actions.js';
import { executeAction, type ExecutionOutcome } from '../browser/execute.js';
import { observe } from '../browser/observe.js';
import { EffectMonitor } from '../effects/monitor.js';
import { AgentError, LlmError } from '../errors.js';
import type { Llm } from '../llm.js';
import type { Persona } from '../personas.js';
import { detectSignals, type FrictionSignal } from '../signals/detectors.js';
import { captureStep } from '../trajectory/capture.js';
import type { SessionRecorder } from '../trajectory/recorder.js';
import type { Trajectory } from '../trajectory/schema.js';
import { buildMessages, type EarlierTask } from './prompt.js';

export interface SessionOptions {
  page: Page;
  llm: Llm;
  persona: Persona;
  task: string;
  startUrl: string;
  /**
   * Tasks already finished in this browser, oldest first. When present the session continues from
   * the current page (cookies, storage and location carry over) instead of loading `startUrl`.
   */
  earlier?: readonly EarlierTask[];
  recorder: SessionRecorder;
  /** Upper bound on steps; the persona's patience lowers it further. */
  maxSteps: number;
  now?: () => Date;
}

export interface SessionResult {
  trajectory: Trajectory;
  signals: FrictionSignal[];
}

/**
 * Drive one persona through one task: observe, ask the model, act, judge the effect, record.
 * The session always ends with a recorded status. A model that cannot produce a valid action
 * (after one retry) or an unreachable model ends it as `agent_error`; it is never skipped silently.
 */
export async function runSession(options: SessionOptions): Promise<SessionResult> {
  const { page, llm, persona, task, recorder } = options;
  const now = options.now ?? (() => new Date());
  const budget = Math.max(1, Math.min(options.maxSteps, persona.patience));
  const touch = persona.device.touch;
  const keyboard = persona.preferences?.keyboardOnly === true;
  const earlier = options.earlier ?? [];
  let monitor: EffectMonitor | undefined;

  const finish = async (status: Parameters<SessionRecorder['finish']>[0], reason?: string): Promise<SessionResult> => {
    const trajectory = await recorder.finish(status, reason);
    return { trajectory, signals: detectSignals(trajectory) };
  };

  try {
    if (earlier.length === 0) await page.goto(options.startUrl, { waitUntil: 'load' });
    monitor = await EffectMonitor.attach(page);
    for (let n = 0; n < budget; n++) {
      const startedAt = now();
      const t0 = Date.now();
      // Audit each distinct page once, before the persona's rendering filters touch it.
      const pageUrl = page.url();
      if (!recorder.hasA11y(pageUrl)) await recorder.recordA11y(await auditPage(page));
      const observation = await observe(page, { vision: persona.vision });
      const messages = buildMessages({
        persona,
        task,
        observation,
        history: recorder.snapshot.steps,
        stepsLeft: budget - n,
        earlier,
      });
      let action: Action;
      try {
        action = (await askForAction(llm, messages)).action;
      } catch (error) {
        if (error instanceof AgentError || error instanceof LlmError) return await finish('agent_error', error.message);
        throw error;
      }

      const terminal = action.action === 'done' || action.action === 'give_up';
      if (!terminal) await monitor.begin();
      const outcome: ExecutionOutcome = await executeAction(page, action, { touch, keyboard });
      const effect = terminal ? undefined : await monitor.end();
      await recorder.recordStep(
        captureStep({ observation, action, outcome, ...(effect ? { effect } : {}), startedAt, durationMs: Date.now() - t0 }),
      );
      if (action.action === 'done') return await finish('done', action.summary);
      if (action.action === 'give_up') return await finish('gave_up', action.reason);
    }
    return await finish('budget', `no result after ${String(budget)} steps`);
  } catch (error) {
    // Browser or filesystem failure: keep what was recorded and surface the error to the caller.
    await recorder.finish('agent_error', error instanceof Error ? error.message : String(error)).catch(() => undefined);
    throw error;
  } finally {
    monitor?.dispose();
  }
}
