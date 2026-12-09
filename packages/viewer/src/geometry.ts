import { urlPattern, type Trajectory } from '@usertwin/core/schema';

type Step = Trajectory['steps'][number];

export interface PagePoint {
  x: number;
  /** Document coordinates: the viewport y plus the scroll offset at the time of the action. */
  y: number;
}

export interface ClickPoint extends PagePoint {
  sessionId: string;
  persona: string;
  step: number;
  /** The click changed nothing on the page. */
  dead: boolean;
}

/** Where the pointer went on this step, in document coordinates; undefined for non-pointer actions. */
export function stepPoint(step: Step): PagePoint | undefined {
  const p = step.outcome.point;
  return p === undefined ? undefined : { x: p.x, y: p.y + step.scrollY };
}

/** The pointer positions of a session up to and including `upTo`, in order. */
export function cursorPath(session: Trajectory, upTo: number): (PagePoint & { step: number })[] {
  const out: (PagePoint & { step: number })[] = [];
  for (const step of session.steps) {
    if (step.index > upTo) break;
    const point = stepPoint(step);
    if (point !== undefined) out.push({ ...point, step: step.index });
  }
  return out;
}

/** Every click recorded on pages that share a URL pattern, across all sessions. */
export function clickPoints(sessions: readonly Trajectory[], pattern: string): ClickPoint[] {
  const out: ClickPoint[] = [];
  for (const session of sessions) {
    for (const step of session.steps) {
      if (step.action.action !== 'click' || urlPattern(step.url) !== pattern) continue;
      const point = stepPoint(step);
      if (point === undefined) continue;
      out.push({ ...point, sessionId: session.id, persona: session.persona, step: step.index, dead: step.effect?.kind === 'none' });
    }
  }
  return out;
}

/** Clicks that fall into the viewport shown on a screenshot taken at `scrollY`. */
export function inViewport(points: readonly ClickPoint[], viewport: { width: number; height: number }, scrollY: number): ClickPoint[] {
  return points.filter((p) => p.x >= 0 && p.x <= viewport.width && p.y - scrollY >= 0 && p.y - scrollY <= viewport.height);
}

export interface PersonaRow {
  persona: string;
  sessions: number;
  completed: number;
  averageSteps: number;
  averageSeconds: number;
  signals: number;
  deadClicks: number;
}

/** One row per persona, for comparing how the same task went for different synthetic users. */
export function comparePersonas(sessions: readonly Trajectory[], signalCount: (s: Trajectory) => number): PersonaRow[] {
  const groups = new Map<string, Trajectory[]>();
  for (const s of sessions) groups.set(s.persona, [...(groups.get(s.persona) ?? []), s]);
  return [...groups.entries()]
    .map(([persona, list]) => {
      const seconds = list.map((s) => s.steps.reduce((sum, st) => sum + st.durationMs, 0) / 1000);
      return {
        persona,
        sessions: list.length,
        completed: list.filter((s) => s.status === 'done').length,
        averageSteps: list.reduce((sum, s) => sum + s.steps.length, 0) / list.length,
        averageSeconds: seconds.reduce((a, b) => a + b, 0) / list.length,
        signals: list.reduce((sum, s) => sum + signalCount(s), 0),
        deadClicks: list.reduce((sum, s) => sum + s.steps.filter((st) => st.action.action === 'click' && st.effect?.kind === 'none').length, 0),
      };
    })
    .sort((a, b) => a.persona.localeCompare(b.persona));
}
