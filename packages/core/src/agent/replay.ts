import type { Page } from 'playwright';
import { auditPage } from '../a11y/axe.js';
import type { Action } from '../actions.js';
import { executeAction } from '../browser/execute.js';
import { observe, type MarkedElement } from '../browser/observe.js';
import { EffectMonitor } from '../effects/monitor.js';
import { normalizeName, stableSelector } from '../findings/fingerprint.js';
import type { Persona } from '../personas.js';
import { captureStep, stateHash } from '../trajectory/capture.js';
import type { SessionRecorder } from '../trajectory/recorder.js';
import type { RecordedMark, Trajectory } from '../trajectory/schema.js';

export interface ReplayOptions {
  page: Page;
  persona: Persona;
  /** The recorded session to re-execute. */
  source: Trajectory;
  /** Records the replayed session, so it can be viewed and compared like any other. */
  recorder: SessionRecorder;
  /** Replay against another deployment: the origin of the recorded start URL is replaced by this one. */
  baseUrl?: string;
  now?: () => Date;
}

export interface ReplayStep {
  index: number;
  action: Action['action'];
  /** State hash recorded before the step, and the one seen now. */
  expectedState: string;
  actualState: string;
  stateMatch: boolean;
  /** How the recorded control was found again: by selector, by role and name, or not at all. */
  resolved: 'selector' | 'name' | 'none' | 'n/a';
  /** Effect kind recorded for the step and the one observed now (undefined for terminal steps). */
  expectedEffect: string | undefined;
  actualEffect: string | undefined;
}

export interface ReplayResult {
  sourceId: string;
  trajectory: Trajectory;
  steps: ReplayStep[];
  /** True when every recorded state was reached again and every control was found, without a model. */
  reproduced: boolean;
  /** Index of the first step that could not be replayed. */
  divergedAt?: number;
  reason?: string;
}

/** Replace the origin of `url` with the origin of `baseUrl`. */
export function rebaseUrl(url: string, baseUrl: string | undefined): string {
  if (!baseUrl) return url;
  const target = new URL(url);
  const base = new URL(baseUrl);
  // A base with a path (a preview served under /pr-12/) keeps that prefix.
  const prefix = base.pathname.replace(/\/+$/, '');
  return `${base.origin}${prefix}${target.pathname}${target.search}${target.hash}`;
}

/**
 * Find the control a recorded step acted on among the marks now on the page. A matching stable
 * selector and role wins; otherwise the same role with the same accessible name.
 */
export function findRecordedControl(
  recorded: Pick<RecordedMark, 'role' | 'name' | 'selector'>,
  marks: readonly MarkedElement[],
): { mark: MarkedElement; by: 'selector' | 'name' } | undefined {
  const wantedSelector = stableSelector(recorded.selector);
  const bySelector = marks.filter((m) => m.role === recorded.role && stableSelector(m.selector) === wantedSelector);
  if (bySelector.length === 1 && bySelector[0]) return { mark: bySelector[0], by: 'selector' };
  const wantedName = normalizeName(recorded.name);
  const byName = marks.filter((m) => m.role === recorded.role && wantedName !== '' && normalizeName(m.name) === wantedName);
  if (byName.length === 1 && byName[0]) return { mark: byName[0], by: 'name' };
  // Several look-alikes: prefer the one whose selector also matches.
  const both = byName.filter((m) => stableSelector(m.selector) === wantedSelector);
  if (both.length === 1 && both[0]) return { mark: both[0], by: 'name' };
  return undefined;
}

function withMark(action: Action, mark: number): Action {
  return 'mark' in action ? { ...action, mark } : action;
}

/**
 * Re-execute a recorded session without a model. Every step first checks that the page is in the
 * state the recording saw, finds the recorded control again by fingerprint, then performs the same
 * action. The first state mismatch or missing control stops the replay and is reported, which is
 * what turns a UX flow into a deterministic regression test.
 */
export async function replaySession(options: ReplayOptions): Promise<ReplayResult> {
  const { page, persona, source, recorder } = options;
  const now = options.now ?? (() => new Date());
  const touch = persona.device.touch;
  const keyboard = persona.preferences?.keyboardOnly === true;
  const steps: ReplayStep[] = [];
  let monitor: EffectMonitor | undefined;

  const stop = async (reason: string, index: number): Promise<ReplayResult> => {
    const trajectory = await recorder.finish('agent_error', `replay diverged at step ${String(index)}: ${reason}`);
    return { sourceId: source.id, trajectory, steps, reproduced: false, divergedAt: index, reason };
  };

  try {
    await page.goto(rebaseUrl(source.startUrl, options.baseUrl), { waitUntil: 'load' });
    monitor = await EffectMonitor.attach(page);
    for (const recordedStep of source.steps) {
      const startedAt = now();
      const t0 = Date.now();
      if (!recorder.hasA11y(page.url())) await recorder.recordA11y(await auditPage(page));
      const observation = await observe(page, { vision: persona.vision });
      const actualState = stateHash(observation);
      const base = {
        index: recordedStep.index,
        action: recordedStep.action.action,
        expectedState: recordedStep.stateHash,
        actualState,
        expectedEffect: recordedStep.effect?.kind,
      };
      if (actualState !== recordedStep.stateHash) {
        steps.push({ ...base, stateMatch: false, resolved: 'n/a', actualEffect: undefined });
        return await stop(`the page is not in the recorded state (${observation.url})`, recordedStep.index);
      }

      let action = recordedStep.action;
      let resolved: ReplayStep['resolved'] = 'n/a';
      if ('mark' in action) {
        const wantedMark = action.mark;
        const target = recordedStep.marks.find((m) => m.mark === wantedMark);
        const found = target ? findRecordedControl(target, observation.marks) : undefined;
        if (!found) {
          steps.push({ ...base, stateMatch: true, resolved: 'none', actualEffect: undefined });
          const label = target ? `${target.role} "${target.name}"` : `mark ${String(wantedMark)}`;
          return await stop(`could not find ${label} again`, recordedStep.index);
        }
        action = withMark(action, found.mark.mark);
        resolved = found.by;
      }

      const terminal = action.action === 'done' || action.action === 'give_up';
      if (!terminal) await monitor.begin();
      const outcome = await executeAction(page, action, { touch, keyboard });
      const effect = terminal ? undefined : await monitor.end();
      await recorder.recordStep(
        captureStep({ observation, action, outcome, ...(effect ? { effect } : {}), startedAt, durationMs: Date.now() - t0 }),
      );
      steps.push({ ...base, stateMatch: true, resolved, actualEffect: effect?.kind });
      if (!outcome.ok) return await stop(`the action could not be performed: ${outcome.detail}`, recordedStep.index);
    }
    const status = source.status === 'running' ? 'budget' : source.status;
    const trajectory = await recorder.finish(status, source.endReason);
    return { sourceId: source.id, trajectory, steps, reproduced: true };
  } catch (error) {
    await recorder.finish('agent_error', error instanceof Error ? error.message : String(error)).catch(() => undefined);
    throw error;
  } finally {
    monitor?.dispose();
  }
}
