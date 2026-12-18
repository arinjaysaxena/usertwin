import { randomBytes } from 'node:crypto';
import type { Page } from 'playwright';
import type { Llm } from '../llm.js';
import type { Persona } from '../personas.js';
import { newSessionId, SessionRecorder } from '../trajectory/recorder.js';
import type { EarlierTask } from './prompt.js';
import { runSession, type SessionResult } from './session.js';

export interface JourneyOptions {
  page: Page;
  llm: Llm;
  persona: Persona;
  /** The chain of tasks, in order. */
  tasks: readonly string[];
  startUrl: string;
  /** Directory the sessions are recorded into. */
  sessionsDir: string;
  maxSteps: number;
  /** Called before each task with its 0-based index; return false to stop the journey there. */
  proceed?: (index: number) => boolean;
  /** Called when a task's session has been recorded and is about to start. */
  onTaskStart?: (index: number, id: string) => void;
  journeyId?: string;
}

export interface JourneyResult {
  journeyId: string;
  /** One result per task that ran, in order. */
  results: SessionResult[];
  /** Tasks that never ran because an earlier task did not complete or `proceed` declined. */
  skipped: string[];
}

export function newJourneyId(persona: string, random: () => string = () => randomBytes(3).toString('hex')): string {
  return `journey-${newSessionId(persona, random)}`;
}

/**
 * Run a persona through a chain of tasks in one browser page. Each task is its own recorded
 * session (so findings, reports and signals keep working per task) and the page, cookies and
 * storage carry over from one task to the next. The chain stops at the first task that does not
 * finish with `done`: later tasks would start from a state the persona never reached.
 */
export async function runJourney(options: JourneyOptions): Promise<JourneyResult> {
  const { tasks, persona } = options;
  if (tasks.length === 0) throw new Error('a journey needs at least one task');
  const journeyId = options.journeyId ?? newJourneyId(persona.id);
  const results: SessionResult[] = [];
  const earlier: EarlierTask[] = [];
  for (const [index, task] of tasks.entries()) {
    if (options.proceed && !options.proceed(index)) break;
    const recorder = await SessionRecorder.start(options.sessionsDir, {
      task,
      startUrl: index === 0 ? options.startUrl : options.page.url(),
      persona: persona.id,
      touch: persona.device.touch,
      id: newSessionId(persona.id),
      journey: { id: journeyId, position: index + 1, of: tasks.length },
    });
    options.onTaskStart?.(index, recorder.id);
    const result = await runSession({
      page: options.page,
      llm: options.llm,
      persona,
      task,
      startUrl: options.startUrl,
      earlier: [...earlier],
      recorder,
      maxSteps: options.maxSteps,
    });
    results.push(result);
    if (result.trajectory.status !== 'done') break;
    earlier.push({ task, summary: result.trajectory.endReason ?? '' });
  }
  return { journeyId, results, skipped: tasks.slice(results.length) };
}
