import type { RecordedMark, Trajectory, TrajectoryStep } from '../trajectory/schema.js';

export type SignalKind =
  | 'dead_click'
  | 'rage_click'
  | 'backtrack'
  | 'loop'
  | 'scroll_thrash'
  | 'error_repeat'
  | 'dwell'
  | 'small_target'
  | 'retype'
  | 'unlabeled'
  | 'no_focus_indicator'
  | 'low_contrast'
  | 'vague_link'
  | 'ambiguous_link'
  | 'ambiguous_button'
  | 'vague_button'
  | 'vague_field'
  | 'vague_title'
  | 'shared_title'
  | 'ambiguous_field'
  | 'ambiguous_choice'
  | 'vague_choice'
  | 'filename_name'
  | 'url_name'
  | 'symbol_name'
  | 'long_name'
  | 'truncated_name'
  | 'spelled_name'
  | 'repeated_name'
  | 'shouting_name'
  | 'locked_field'
  | 'toggle_flip'
  | 'stuck_toggle'
  | 'no_role'
  | 'empty_link'
  | 'unannounced_file'
  | 'new_window'
  | 'disabled_click'
  | 'silent_validation'
  | 'unexplained_invalid'
  | 'unmarked_required'
  | 'lost_input'
  | 'altered_input'
  | 'reverted_choice'
  | 'give_up';

/** Relative importance of each signal when findings are scored. */
export const SIGNAL_WEIGHTS: Readonly<Record<SignalKind, number>> = {
  dead_click: 2,
  rage_click: 4,
  backtrack: 1,
  loop: 3,
  scroll_thrash: 2,
  error_repeat: 3,
  dwell: 1,
  small_target: 2,
  retype: 2,
  unlabeled: 2,
  no_focus_indicator: 2,
  low_contrast: 2,
  vague_link: 1,
  ambiguous_link: 1,
  ambiguous_button: 1,
  vague_button: 1,
  vague_field: 1,
  vague_title: 1,
  shared_title: 1,
  ambiguous_field: 1,
  ambiguous_choice: 1,
  vague_choice: 1,
  filename_name: 1,
  url_name: 1,
  symbol_name: 1,
  long_name: 1,
  truncated_name: 1,
  spelled_name: 1,
  repeated_name: 1,
  shouting_name: 1,
  locked_field: 2,
  toggle_flip: 2,
  stuck_toggle: 2,
  no_role: 1,
  empty_link: 2,
  unannounced_file: 1,
  new_window: 1,
  disabled_click: 2,
  silent_validation: 3,
  unexplained_invalid: 3,
  unmarked_required: 2,
  lost_input: 3,
  altered_input: 2,
  reverted_choice: 3,
  give_up: 5,
};

export interface SignalTarget {
  role: string;
  name: string;
  selector: string;
}

export interface FrictionSignal {
  kind: SignalKind;
  /** Indices of the steps that evidence the signal, ascending. */
  steps: number[];
  target?: SignalTarget;
  detail: string;
  weight: number;
}

export interface DetectorOptions {
  /** Clicks on one element needed to count as rage clicking. */
  rageClicks: number;
  /** Window in which those clicks must fall. */
  rageWindowMs: number;
  /** Visits to the same state needed to call it a loop. */
  loopVisits: number;
  /** Alternating scroll actions needed to call it thrash. */
  thrashScrolls: number;
  /** Entries into one field that make it a retype. */
  retypes: number;
  /** Smallest tap target, in CSS pixels, a touch persona is expected to hit (WCAG 2.5.8). */
  minTargetSize: number;
  /** Lowest text contrast ratio for normal text (WCAG 1.4.3). */
  minContrast: number;
  /** Lowest text contrast ratio for large text (WCAG 1.4.3). */
  minLargeContrast: number;
  /** Matches think-aloud text that expresses confusion. */
  confusion: RegExp;
}

export const DEFAULT_DETECTOR_OPTIONS: DetectorOptions = {
  rageClicks: 3,
  rageWindowMs: 4000,
  loopVisits: 3,
  thrashScrolls: 3,
  retypes: 3,
  minTargetSize: 24,
  minContrast: 4.5,
  minLargeContrast: 3,
  confusion:
    /\b(confus\w*|unclear|not sure|unsure|don'?t understand|do not understand|can'?t find|cannot find|can'?t see|no idea|where (is|do|can)|lost|stuck|hmm+|puzzl\w*|strange|weird)\b/i,
};

function signal(kind: SignalKind, steps: number[], detail: string, target?: SignalTarget): FrictionSignal {
  return { kind, steps, detail, weight: SIGNAL_WEIGHTS[kind], ...(target ? { target } : {}) };
}

/** The element a mark-based action pointed at, as it looked on that step. */
export function targetOf(step: TrajectoryStep): SignalTarget | undefined {
  const a = step.action;
  if (a.action !== 'click' && a.action !== 'type' && a.action !== 'select') return undefined;
  const mark: RecordedMark | undefined = step.marks.find((m) => m.mark === a.mark);
  return mark ? { role: mark.role, name: mark.name, selector: mark.selector } : undefined;
}

function label(target: SignalTarget | undefined): string {
  if (!target) return 'an element';
  return target.name ? `${target.role} "${target.name}"` : target.role;
}

function pathOf(url: string): string {
  try {
    return new URL(url).pathname;
  } catch {
    return url;
  }
}

/** True when the element a click pointed at was disabled (`disabled` or `aria-disabled`) on that step. */
function isDisabledTarget(step: TrajectoryStep): boolean {
  const a = step.action;
  if (a.action !== 'click') return false;
  return step.marks.find((m) => m.mark === a.mark)?.state.disabled === true;
}

/** True when the click pointed at a button (not a link or a field). */
function isButtonTarget(step: TrajectoryStep): boolean {
  const a = step.action;
  return a.action === 'click' && step.marks.find((m) => m.mark === a.mark)?.role === 'button';
}

/** Required, enabled fields (and required checkboxes) that were still empty on that step. */
function emptyRequiredFields(step: TrajectoryStep): RecordedMark[] {
  return step.marks.filter((m) => {
    if (m.state.required !== true || m.state.disabled === true || m.state.readonly === true) return false;
    if (m.role === 'checkbox') return m.state.checked === false;
    return FIELD_ROLES.has(m.role) && (m.state.value ?? '') === '';
  });
}

/** A click that landed (the action ran) but changed nothing a user could see or that left the browser. */
export function detectDeadClicks(session: Trajectory): FrictionSignal[] {
  const out: FrictionSignal[] = [];
  for (const step of session.steps) {
    if (step.action.action !== 'click' || !step.outcome.ok || step.effect?.kind !== 'none') continue;
    if (isDisabledTarget(step)) continue; // reported as `disabled_click`
    if (emptyRequiredFields(step).length > 0 && isButtonTarget(step)) continue; // reported as `silent_validation`
    const target = targetOf(step);
    out.push(signal('dead_click', [step.index], `click on ${label(target)} had no observable effect`, target));
  }
  return out;
}

/** Repeated clicks on one element in quick succession; one signal per burst. */
export function detectRageClicks(session: Trajectory, options: DetectorOptions = DEFAULT_DETECTOR_OPTIONS): FrictionSignal[] {
  const byElement = new Map<string, { step: TrajectoryStep; at: number; target: SignalTarget }[]>();
  for (const step of session.steps) {
    if (step.action.action !== 'click' || !step.outcome.ok) continue;
    const target = targetOf(step);
    if (!target) continue;
    const key = `${pathOf(step.url)}\u0000${target.selector}`;
    const list = byElement.get(key) ?? [];
    list.push({ step, at: Date.parse(step.startedAt), target });
    byElement.set(key, list);
  }
  const out: FrictionSignal[] = [];
  for (const clicks of byElement.values()) {
    let i = 0;
    while (i < clicks.length) {
      const first = clicks[i];
      if (!first) break;
      let j = i;
      while (j + 1 < clicks.length && (clicks[j + 1]?.at ?? Infinity) - first.at <= options.rageWindowMs) j++;
      const count = j - i + 1;
      if (count >= options.rageClicks) {
        const burst = clicks.slice(i, j + 1);
        out.push(
          signal('rage_click', burst.map((c) => c.step.index), `${String(count)} rapid clicks on ${label(first.target)}`, first.target),
        );
        i = j + 1;
      } else i++;
    }
  }
  return out.sort((a, b) => (a.steps[0] ?? 0) - (b.steps[0] ?? 0));
}

/** `back()` calls and returns to a state seen earlier (other than by pressing back, which is already counted). */
export function detectBacktracks(session: Trajectory): FrictionSignal[] {
  const out: FrictionSignal[] = [];
  const seen = new Map<string, number>();
  session.steps.forEach((step, i) => {
    const prev = session.steps[i - 1];
    if (step.action.action === 'back') {
      out.push(signal('backtrack', [step.index], 'pressed back'));
    } else if (prev && prev.action.action !== 'back' && prev.stateHash !== step.stateHash) {
      const earlier = seen.get(step.stateHash);
      if (earlier !== undefined) {
        out.push(signal('backtrack', [earlier, step.index], `returned to ${pathOf(step.url)} seen at step ${String(earlier + 1)}`));
      }
    }
    if (!seen.has(step.stateHash)) seen.set(step.stateHash, step.index);
  });
  return out;
}

/** The same page state visited several times: the user is going round in circles. */
export function detectLoops(session: Trajectory, options: DetectorOptions = DEFAULT_DETECTOR_OPTIONS): FrictionSignal[] {
  const visits = new Map<string, TrajectoryStep[]>();
  for (const step of session.steps) visits.set(step.stateHash, [...(visits.get(step.stateHash) ?? []), step]);
  const out: FrictionSignal[] = [];
  for (const steps of visits.values()) {
    const first = steps[0];
    if (!first || steps.length < options.loopVisits) continue;
    out.push(signal('loop', steps.map((s) => s.index), `same state on ${pathOf(first.url)} visited ${String(steps.length)} times`));
  }
  return out.sort((a, b) => (a.steps[0] ?? 0) - (b.steps[0] ?? 0));
}

/** Scroll up/down/up with nothing else in between. */
export function detectScrollThrash(session: Trajectory, options: DetectorOptions = DEFAULT_DETECTOR_OPTIONS): FrictionSignal[] {
  const out: FrictionSignal[] = [];
  let run: TrajectoryStep[] = [];
  const flush = (): void => {
    if (run.length >= options.thrashScrolls) {
      out.push(signal('scroll_thrash', run.map((s) => s.index), `scrolled back and forth ${String(run.length)} times without acting`));
    }
    run = [];
  };
  for (const step of session.steps) {
    const a = step.action;
    if (a.action !== 'scroll') {
      flush();
      continue;
    }
    const last = run[run.length - 1];
    if (last?.action.action === 'scroll' && last.action.direction === a.direction) flush();
    run.push(step);
  }
  flush();
  return out;
}

/**
 * The same validation message appearing again. A message counts as seen on a step when it newly
 * appeared, or when it was already on screen and the step's click changed the page again (the user
 * resubmitted and the form answered with the same complaint).
 */
export function detectErrorRepeats(session: Trajectory): FrictionSignal[] {
  const first = new Map<string, number>();
  const reported = new Set<string>();
  const out: FrictionSignal[] = [];
  for (const step of session.steps) {
    const effect = step.effect;
    if (!effect) continue;
    const reasserted = step.action.action === 'click' && effect.kind !== 'none' ? effect.messages : [];
    for (const message of new Set([...effect.evidence.newMessages, ...reasserted])) {
      const earlier = first.get(message);
      if (earlier === undefined) first.set(message, step.index);
      else if (!reported.has(message)) {
        reported.add(message);
        out.push(signal('error_repeat', [earlier, step.index], `validation message "${message}" shown again`, targetOf(step)));
      }
    }
  }
  return out;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? (sorted[mid] ?? 0) : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
}

/** Think-aloud that voices confusion on a step that took longer than the session's median. */
export function detectDwell(session: Trajectory, options: DetectorOptions = DEFAULT_DETECTOR_OPTIONS): FrictionSignal[] {
  if (session.steps.length < 2) return [];
  const mid = median(session.steps.map((s) => s.durationMs));
  return session.steps
    .filter((s) => s.durationMs > mid && options.confusion.test(s.action.think_aloud))
    .map((s) => signal('dwell', [s.index], `confused for ${String(s.durationMs)}ms (median ${String(mid)}ms): "${s.action.think_aloud}"`, targetOf(s)));
}

/**
 * The same field was typed into again and again on one page: the first entries did not work out
 * (a format the field rejects, a value that was cleared) and the user kept trying. One signal per
 * field and page, listing every entry. Entries that failed to run are not counted; they are
 * reported as invalid actions on their own.
 */
export function detectRetypes(session: Trajectory, options: DetectorOptions = DEFAULT_DETECTOR_OPTIONS): FrictionSignal[] {
  const groups = new Map<string, { steps: number[]; target: SignalTarget }>();
  for (const step of session.steps) {
    if (step.action.action !== 'type' || !step.outcome.ok) continue;
    const target = targetOf(step);
    if (!target) continue;
    const key = `${pathOf(step.url)}\u0000${target.selector}`;
    const group = groups.get(key) ?? { steps: [], target };
    group.steps.push(step.index);
    groups.set(key, group);
  }
  return [...groups.values()]
    .filter((g) => g.steps.length >= options.retypes)
    .map((g) => signal('retype', g.steps, `${label(g.target)} was typed into ${String(g.steps.length)} times`, g.target));
}

/**
 * A control was clicked, typed into or selected although it has no accessible name: no label, no
 * text, no alt text, no title. A screen reader announces it as just "button" or "edit text", and
 * speech-control users have nothing to say to reach it (WCAG 4.1.2, 2.5.3). One signal per
 * element and page, listing every step on it. Elements without a role of their own (clickable
 * containers) are left out, since the missing name is not their only problem.
 */
export function detectUnlabeled(session: Trajectory): FrictionSignal[] {
  const groups = new Map<string, { steps: number[]; target: SignalTarget }>();
  for (const step of session.steps) {
    if (!step.outcome.ok) continue;
    const target = targetOf(step);
    if (target?.name.trim() !== '' || target.role === 'generic') continue;
    const key = `${pathOf(step.url)}\u0000${target.selector}`;
    const group = groups.get(key) ?? { steps: [], target };
    group.steps.push(step.index);
    groups.set(key, group);
  }
  return [...groups.values()].map((g) =>
    signal('unlabeled', g.steps, `${label(g.target)} has no accessible name (${g.target.selector})`, g.target),
  );
}

/**
 * A keyboard-only persona tabbed to a control and nothing about it looked different once it had
 * focus (no outline, shadow, border, background or colour change; WCAG 2.4.7). The browser
 * measures this in the page while it moves focus, so the recording carries `noFocusIndicator` on
 * the step. One signal per element and page, listing every step on it.
 */
export function detectNoFocusIndicator(session: Trajectory): FrictionSignal[] {
  const groups = new Map<string, { steps: number[]; target: SignalTarget }>();
  for (const step of session.steps) {
    if (!step.outcome.ok || step.outcome.noFocusIndicator !== true) continue;
    const target = targetOf(step);
    if (!target) continue;
    const key = `${pathOf(step.url)}\u0000${target.selector}`;
    const group = groups.get(key) ?? { steps: [], target };
    group.steps.push(step.index);
    groups.set(key, group);
  }
  return [...groups.values()].map((g) =>
    signal('no_focus_indicator', g.steps, `${label(g.target)} shows no visible focus indicator (${g.target.selector})`, g.target),
  );
}

/**
 * A control that was clicked, typed into or selected shows text below the minimum contrast against
 * its background (WCAG 1.4.3: 4.5:1, or 3:1 for large text). The page scan measures it, so the
 * recording carries the ratio on the mark; controls whose background could not be worked out (an
 * image, a gradient) and disabled controls (exempt) have none. One signal per element and page,
 * listing every step on it.
 */
export function detectLowContrast(session: Trajectory, options: DetectorOptions = DEFAULT_DETECTOR_OPTIONS): FrictionSignal[] {
  const groups = new Map<string, { steps: number[]; target: SignalTarget; ratio: number; minimum: number }>();
  for (const step of session.steps) {
    const a = step.action;
    if (!step.outcome.ok || (a.action !== 'click' && a.action !== 'type' && a.action !== 'select')) continue;
    const mark = step.marks.find((m) => m.mark === a.mark);
    if (mark?.contrast === undefined || mark.state.disabled === true) continue;
    const minimum = mark.largeText === true ? options.minLargeContrast : options.minContrast;
    if (mark.contrast >= minimum) continue;
    const key = `${pathOf(step.url)}\u0000${mark.selector}`;
    const group = groups.get(key) ?? {
      steps: [],
      target: { role: mark.role, name: mark.name, selector: mark.selector },
      ratio: mark.contrast,
      minimum,
    };
    group.steps.push(step.index);
    groups.set(key, group);
  }
  return [...groups.values()].map((g) =>
    signal(
      'low_contrast',
      g.steps,
      `${label(g.target)} has text contrast ${String(g.ratio)}:1, below the ${String(g.minimum)}:1 minimum`,
      g.target,
    ),
  );
}

/** Link texts that say nothing about where the link goes, compared after normalising (see `isVagueLinkText`). */
const VAGUE_LINK_TEXTS = new Set([
  'here',
  'click here',
  'click',
  'tap here',
  'link',
  'this link',
  'more',
  'read more',
  'learn more',
  'more info',
  'more information',
  'more details',
  'details',
  'continue reading',
  'see more',
  'see details',
]);

/** True when a link's name is a stock phrase such as "click here" or "read more". */
export function isVagueLinkText(name: string): boolean {
  return VAGUE_LINK_TEXTS.has(normaliseLinkText(name));
}

/** A link name lower-cased with punctuation dropped and spaces collapsed, for comparing link texts. */
function normaliseLinkText(name: string): string {
  return name
    .toLowerCase()
    .replace(/[\p{P}\p{S}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Where a link goes, as an absolute URL without its fragment (`undefined` when it has no usable href). */
function destinationOf(href: string | undefined, base: string): string | undefined {
  if (!href) return undefined;
  try {
    const url = new URL(href, base);
    url.hash = '';
    return url.href;
  } catch {
    return undefined;
  }
}

/**
 * A link was followed although its text is a stock phrase ("click here", "read more") that says
 * nothing about the destination. Screen-reader users list links out of context and cannot tell
 * such links apart (WCAG 2.4.4). One signal per element and page, listing every click on it.
 * Only links count, and only the link's own name: a surrounding sentence or an `aria-describedby`
 * that would give it context is not seen, so the weight is low.
 */
export function detectVagueLinks(session: Trajectory): FrictionSignal[] {
  const groups = new Map<string, { steps: number[]; target: SignalTarget }>();
  for (const step of session.steps) {
    if (!step.outcome.ok || step.action.action !== 'click') continue;
    const target = targetOf(step);
    if (target?.role !== 'link' || !isVagueLinkText(target.name)) continue;
    const key = `${pathOf(step.url)}\u0000${target.selector}`;
    const group = groups.get(key) ?? { steps: [], target };
    group.steps.push(step.index);
    groups.set(key, group);
  }
  return [...groups.values()].map((g) =>
    signal('vague_link', g.steps, `${label(g.target)} does not say where it leads (${g.target.selector})`, g.target),
  );
}

/**
 * A link was followed although another link on the same page has the same text and goes somewhere
 * else, so the text alone does not say which one it is (WCAG 2.4.4: the purpose of a link follows
 * from its text, or from its context). Links that share a destination are not ambiguous, and
 * links with no text or a stock phrase are left to `unlabeled` and `vague_link`. One signal per
 * element and page, listing every click on it. Only the link's own name is compared, so a
 * different surrounding context (the heading of each card) is not seen, hence the low weight.
 */
export function detectAmbiguousLinks(session: Trajectory): FrictionSignal[] {
  const groups = new Map<string, { steps: number[]; target: SignalTarget; others: number }>();
  for (const step of session.steps) {
    if (!step.outcome.ok || step.action.action !== 'click') continue;
    const action = step.action;
    const mark = step.marks.find((m) => m.mark === action.mark);
    if (mark?.role !== 'link') continue;
    const text = normaliseLinkText(mark.name);
    const here = destinationOf(mark.href, step.url);
    if (text === '' || here === undefined || VAGUE_LINK_TEXTS.has(text)) continue;
    const elsewhere = new Set<string>();
    for (const other of step.marks) {
      if (other.mark === mark.mark || other.role !== 'link' || normaliseLinkText(other.name) !== text) continue;
      const there = destinationOf(other.href, step.url);
      if (there !== undefined && there !== here) elsewhere.add(there);
    }
    if (elsewhere.size === 0) continue;
    const key = `${pathOf(step.url)}\u0000${mark.selector}`;
    const group = groups.get(key) ?? {
      steps: [],
      target: { role: mark.role, name: mark.name, selector: mark.selector },
      others: elsewhere.size,
    };
    group.steps.push(step.index);
    groups.set(key, group);
  }
  return [...groups.values()].map((g) =>
    signal(
      'ambiguous_link',
      g.steps,
      `${label(g.target)} has the same text as ${String(g.others)} other ${g.others === 1 ? 'link that goes' : 'links that go'} elsewhere (${g.target.selector})`,
      g.target,
    ),
  );
}

/**
 * A button was clicked although other buttons on the same page carry exactly the same name (a
 * list of rows that each say "Delete"), so the name alone does not say which item it acts on
 * (WCAG 2.4.6, 4.1.2: a name that is unique within its context, or an `aria-label` that adds it).
 * Unlike links, buttons have no address to compare, so any repeat counts. Controls with no name
 * are left to `unlabeled`. One signal per element and page, listing every click on it. Only the
 * control's own name is compared, so a visible row heading next to it is not seen, hence the low
 * weight. Steps that failed to run are not counted.
 */
export function detectAmbiguousButtons(session: Trajectory): FrictionSignal[] {
  const groups = new Map<string, { steps: number[]; target: SignalTarget; others: number }>();
  for (const step of session.steps) {
    if (!step.outcome.ok || step.action.action !== 'click') continue;
    const action = step.action;
    const mark = step.marks.find((m) => m.mark === action.mark);
    if (mark?.role !== 'button') continue;
    const text = normaliseLinkText(mark.name);
    if (text === '') continue;
    const others = step.marks.filter((o) => o.mark !== mark.mark && o.role === 'button' && normaliseLinkText(o.name) === text).length;
    if (others === 0) continue;
    const key = `${pathOf(step.url)}\u0000${mark.selector}`;
    const group = groups.get(key) ?? {
      steps: [],
      target: { role: mark.role, name: mark.name, selector: mark.selector },
      others,
    };
    group.steps.push(step.index);
    groups.set(key, group);
  }
  return [...groups.values()].map((g) =>
    signal(
      'ambiguous_button',
      g.steps,
      `${label(g.target)} has the same name as ${String(g.others)} other ${g.others === 1 ? 'button' : 'buttons'} (${g.target.selector})`,
      g.target,
    ),
  );
}

/** Roles of controls a person types or chooses a value in; their names are compared by `detectAmbiguousFields`. */
const FIELD_ROLES = new Set(['textbox', 'searchbox', 'combobox', 'listbox', 'spinbutton']);

/**
 * A field was typed into or chosen from although other fields on the same page carry exactly the
 * same name (two inputs that both say "Address", a shipping and a billing block without a group
 * label), so a screen-reader user listing the fields cannot tell which is which (WCAG 2.4.6, 3.3.2).
 * Fields with no name are left to `unlabeled`. One signal per element and page, listing every step
 * on it. Only the field's own name is compared, so a visible group heading next to it is not seen,
 * hence the low weight. Steps that failed to run are not counted.
 */
export function detectAmbiguousFields(session: Trajectory): FrictionSignal[] {
  const groups = new Map<string, { steps: number[]; target: SignalTarget; others: number }>();
  for (const step of session.steps) {
    if (!step.outcome.ok || (step.action.action !== 'type' && step.action.action !== 'select')) continue;
    const action = step.action;
    const mark = step.marks.find((m) => m.mark === action.mark);
    if (!mark || !FIELD_ROLES.has(mark.role)) continue;
    const text = normaliseLinkText(mark.name);
    if (text === '') continue;
    const others = step.marks.filter((o) => o.mark !== mark.mark && FIELD_ROLES.has(o.role) && normaliseLinkText(o.name) === text).length;
    if (others === 0) continue;
    const key = `${pathOf(step.url)}\u0000${mark.selector}`;
    const group = groups.get(key) ?? {
      steps: [],
      target: { role: mark.role, name: mark.name, selector: mark.selector },
      others,
    };
    group.steps.push(step.index);
    groups.set(key, group);
  }
  return [...groups.values()].map((g) =>
    signal(
      'ambiguous_field',
      g.steps,
      `${label(g.target)} has the same name as ${String(g.others)} other ${g.others === 1 ? 'field' : 'fields'} (${g.target.selector})`,
      g.target,
    ),
  );
}

/** Roles of controls a person ticks or picks by clicking; their names are compared by `detectAmbiguousChoices`. */
const CHOICE_ROLES = new Set(['checkbox', 'radio', 'switch']);

/**
 * A checkbox, radio button or switch was clicked although other such controls on the same page
 * carry exactly the same name (a list of rows that each offer "Yes", two options that both say
 * "Subscribe"), so a screen-reader user listing the controls cannot tell which choice is which
 * (WCAG 2.4.6, 3.3.2). Controls with no name are left to `unlabeled`. One signal per element and
 * page, listing every click on it. Only the control's own name is compared, so a visible group
 * heading next to it is not seen, hence the low weight. Steps that failed to run are not counted.
 */
export function detectAmbiguousChoices(session: Trajectory): FrictionSignal[] {
  const groups = new Map<string, { steps: number[]; target: SignalTarget; others: number }>();
  for (const step of session.steps) {
    if (!step.outcome.ok || step.action.action !== 'click') continue;
    const action = step.action;
    const mark = step.marks.find((m) => m.mark === action.mark);
    if (!mark || !CHOICE_ROLES.has(mark.role)) continue;
    const text = normaliseLinkText(mark.name);
    if (text === '') continue;
    const others = step.marks.filter((o) => o.mark !== mark.mark && CHOICE_ROLES.has(o.role) && normaliseLinkText(o.name) === text).length;
    if (others === 0) continue;
    const key = `${pathOf(step.url)}\u0000${mark.selector}`;
    const group = groups.get(key) ?? {
      steps: [],
      target: { role: mark.role, name: mark.name, selector: mark.selector },
      others,
    };
    group.steps.push(step.index);
    groups.set(key, group);
  }
  return [...groups.values()].map((g) =>
    signal(
      'ambiguous_choice',
      g.steps,
      `${label(g.target)} has the same name as ${String(g.others)} other ${g.others === 1 ? 'choice' : 'choices'} (${g.target.selector})`,
      g.target,
    ),
  );
}

/** Choice names that describe the control instead of the choice, compared after normalising (see `isVagueChoiceName`). */
const VAGUE_CHOICE_NAMES = new Set([
  'checkbox', 'check box', 'check', 'tick box', 'radio', 'radio button', 'radio box', 'radio input', 'switch', 'toggle', 'toggle switch',
  'option', 'choice', 'item', 'select', 'selection', 'untitled', 'label', 'checkbox label', 'radio label',
]);

/** True when a choice's name is a stock phrase such as "Checkbox" or "Option 2" that says nothing about what it selects. */
export function isVagueChoiceName(name: string): boolean {
  const text = normaliseLinkText(name);
  return VAGUE_CHOICE_NAMES.has(text) || /^(option|choice|item|checkbox|radio|switch|toggle) \d{1,2}$/.test(text);
}

/**
 * A checkbox, radio button or switch was clicked although its name ("Checkbox", "Option 2") says
 * nothing about what it selects, so a screen-reader user listing the controls hears the kind of
 * control and no choice (WCAG 2.4.6, 3.3.2). Controls with no name are left to `unlabeled` and
 * names that other choices share to `ambiguous_choice`. One signal per element and page, listing
 * every click on it. Only the control's own name is read, so the weight is low. Steps that failed
 * to run are not counted.
 */
export function detectVagueChoices(session: Trajectory): FrictionSignal[] {
  const groups = new Map<string, { steps: number[]; target: SignalTarget }>();
  for (const step of session.steps) {
    if (!step.outcome.ok || step.action.action !== 'click') continue;
    const target = targetOf(step);
    if (!target || !CHOICE_ROLES.has(target.role) || !isVagueChoiceName(target.name)) continue;
    const key = `${pathOf(step.url)}\u0000${target.selector}`;
    const group = groups.get(key) ?? { steps: [], target };
    group.steps.push(step.index);
    groups.set(key, group);
  }
  return [...groups.values()].map((g) =>
    signal('vague_choice', g.steps, `${label(g.target)} does not say what it selects (${g.target.selector})`, g.target),
  );
}

/** An image file name with no spaces, which is what a browser falls back to when an image has no alt text. */
const IMAGE_FILE_NAME = /^[^\s/\\]+\.(?:png|jpe?g|gif|svg|webp|avif|ico|bmp)$/i;

/** True when a name is an image file name such as "icon-arrow.svg" or "IMG_0231.PNG". */
export function isFileNameName(name: string): boolean {
  return IMAGE_FILE_NAME.test(name.trim());
}

/**
 * A link or button was clicked although its name is an image file name ("icon-arrow.svg"), the
 * fallback for an image with no alt text, so a screen-reader user hears a file name and not the
 * action or destination (WCAG 1.1.1, 2.4.4, 4.1.2). Controls with no name are left to `unlabeled`.
 * One signal per element and page, listing every click on it. Steps that failed to run are not counted.
 */
export function detectFilenameNames(session: Trajectory): FrictionSignal[] {
  const groups = new Map<string, { steps: number[]; target: SignalTarget }>();
  for (const step of session.steps) {
    if (!step.outcome.ok || step.action.action !== 'click') continue;
    const target = targetOf(step);
    if (!target || (target.role !== 'link' && target.role !== 'button') || !isFileNameName(target.name)) continue;
    const key = `${pathOf(step.url)}\u0000${target.selector}`;
    const group = groups.get(key) ?? { steps: [], target };
    group.steps.push(step.index);
    groups.set(key, group);
  }
  return [...groups.values()].map((g) =>
    signal('filename_name', g.steps, `${label(g.target)} is named after an image file, not what it does (${g.target.selector})`, g.target),
  );
}

/** A web address standing alone: a scheme or `www.` prefix and no spaces. */
const URL_NAME = /^(?:[a-z][a-z0-9+.-]*:\/\/|www\.)\S+$/i;

/** True when a link name is a bare web address such as "https://example.com/pricing" or "www.example.com". */
export function isUrlName(name: string): boolean {
  return URL_NAME.test(name.trim());
}

/**
 * A link was followed although its text is a bare web address ("https://example.com/pricing/plans"),
 * which a screen reader reads out character by character and which says nothing about the page it
 * leads to (WCAG 2.4.4). Links with no name are left to `unlabeled`. One signal per element and page,
 * listing every click on it. Steps that failed to run are not counted.
 */
export function detectUrlNames(session: Trajectory): FrictionSignal[] {
  const groups = new Map<string, { steps: number[]; target: SignalTarget }>();
  for (const step of session.steps) {
    if (!step.outcome.ok || step.action.action !== 'click') continue;
    const target = targetOf(step);
    if (target?.role !== 'link' || !isUrlName(target.name)) continue;
    const key = `${pathOf(step.url)}\u0000${target.selector}`;
    const group = groups.get(key) ?? { steps: [], target };
    group.steps.push(step.index);
    groups.set(key, group);
  }
  return [...groups.values()].map((g) =>
    signal('url_name', g.steps, `${label(g.target)} is named with a web address, not where it leads (${g.target.selector})`, g.target),
  );
}

/** True when a name has text but no letter or digit in it, such as "×", ">>", "☰" or "🔍". */
export function isSymbolName(name: string): boolean {
  const text = name.trim();
  return text !== '' && !/[\p{L}\p{N}]/u.test(text);
}

/**
 * A link or button was clicked although its name is only symbols or punctuation ("×", ">>", "☰", "🔍"),
 * which screen readers skip, read as "multiplication sign" or announce differently from one another,
 * so the name does not say what the control does (WCAG 2.4.4, 4.1.2). Controls with no name are left
 * to `unlabeled`. One signal per element and page, listing every click on it. Steps that failed to
 * run are not counted.
 */
export function detectSymbolNames(session: Trajectory): FrictionSignal[] {
  const groups = new Map<string, { steps: number[]; target: SignalTarget }>();
  for (const step of session.steps) {
    if (!step.outcome.ok || step.action.action !== 'click') continue;
    const target = targetOf(step);
    if (!target || (target.role !== 'link' && target.role !== 'button') || !isSymbolName(target.name)) continue;
    const key = `${pathOf(step.url)}\u0000${target.selector}`;
    const group = groups.get(key) ?? { steps: [], target };
    group.steps.push(step.index);
    groups.set(key, group);
  }
  return [...groups.values()].map((g) =>
    signal('symbol_name', g.steps, `${label(g.target)} is named with symbols only, not what it does (${g.target.selector})`, g.target),
  );
}

/** Longest name, in characters, a link or button can have before it stops being a name. */
export const LONG_NAME_LENGTH = 120;

/** True when a name, with its whitespace collapsed, is longer than {@link LONG_NAME_LENGTH} characters. */
export function isLongName(name: string): boolean {
  return (name.replace(/\s+/g, ' ').trim().match(/./gsu) ?? []).length > LONG_NAME_LENGTH;
}

/**
 * A link or button was clicked although its name runs past 120 characters, usually a whole card,
 * teaser or paragraph wrapped in one link. A screen reader reads all of it each time the control is
 * reached and a voice-control user cannot say it, so the name is not a concise label of what the
 * control does (WCAG 2.4.4, 2.4.6). One signal per element and page, listing every click on it.
 * Steps that failed to run are not counted.
 */
export function detectLongNames(session: Trajectory): FrictionSignal[] {
  const groups = new Map<string, { steps: number[]; target: SignalTarget }>();
  for (const step of session.steps) {
    if (!step.outcome.ok || step.action.action !== 'click') continue;
    const target = targetOf(step);
    if (!target || (target.role !== 'link' && target.role !== 'button') || !isLongName(target.name)) continue;
    const key = `${pathOf(step.url)}\u0000${target.selector}`;
    const group = groups.get(key) ?? { steps: [], target };
    group.steps.push(step.index);
    groups.set(key, group);
  }
  return [...groups.values()].map((g) =>
    signal('long_name', g.steps, `${label(g.target)} has a name over ${String(LONG_NAME_LENGTH)} characters long, not a short label (${g.target.selector})`, g.target),
  );
}

/** Fewest words a link name needs before its trailing ellipsis counts as a cut-off, so "Read more..." stays a vague link. */
export const TRUNCATED_NAME_MIN_WORDS = 3;

/** True when a name ends in an ellipsis (`\u2026` or `...`) after at least {@link TRUNCATED_NAME_MIN_WORDS} words. */
export function isTruncatedName(name: string): boolean {
  const text = name.replace(/\s+/g, ' ').trim();
  const match = /^(.*\S)\s*(?:\u2026|\.{3})$/su.exec(text);
  if (!match?.[1]) return false;
  return match[1].split(' ').filter((word) => /[\p{L}\p{N}]/u.test(word)).length >= TRUNCATED_NAME_MIN_WORDS;
}

/**
 * A link was followed although its name stops mid-sentence with an ellipsis ("Our new pricing plans for sma\u2026"),
 * typically a headline cut to a length limit by the server rather than by CSS, so the name read out by a
 * screen reader or shown in a links list is incomplete and may not say where the link goes (WCAG 2.4.4).
 * Buttons are left alone because a trailing ellipsis on a command ("Save as...") conventionally means a
 * dialog opens. One signal per element and page, listing every click on it. Steps that failed to run are
 * not counted.
 */
export function detectTruncatedNames(session: Trajectory): FrictionSignal[] {
  const groups = new Map<string, { steps: number[]; target: SignalTarget }>();
  for (const step of session.steps) {
    if (!step.outcome.ok || step.action.action !== 'click') continue;
    const target = targetOf(step);
    if (target?.role !== 'link' || !isTruncatedName(target.name)) continue;
    const key = `${pathOf(step.url)}\u0000${target.selector}`;
    const group = groups.get(key) ?? { steps: [], target };
    group.steps.push(step.index);
    groups.set(key, group);
  }
  return [...groups.values()].map((g) =>
    signal('truncated_name', g.steps, `${label(g.target)} has a name that is cut off with an ellipsis (${g.target.selector})`, g.target),
  );
}

/** Fewest single letters in a row that make a name read as spelled out. */
export const SPELLED_NAME_MIN_LETTERS = 4;

/** True when a name is made only of single letters set apart by spaces ("S H O P  N O W"), at least {@link SPELLED_NAME_MIN_LETTERS} of them. */
export function isSpelledName(name: string): boolean {
  const letters = name.replace(/\s+/g, ' ').trim().split(' ');
  return letters.length >= SPELLED_NAME_MIN_LETTERS && letters.every((l) => /^\p{L}$/u.test(l));
}

/**
 * A link or button was clicked although its name is spelled out one letter at a time ("S H O P  N O W"),
 * a letter-spacing effect made with real spaces, so a screen reader announces each letter on its own,
 * a braille display shows a string of letters, and the name cannot be found by text or said by voice
 * (WCAG 1.3.2, 2.4.6). Spacing done in CSS leaves the name intact and is not flagged. One signal per
 * element and page, listing every click on it. Steps that failed to run are not counted.
 */
export function detectSpelledNames(session: Trajectory): FrictionSignal[] {
  const groups = new Map<string, { steps: number[]; target: SignalTarget }>();
  for (const step of session.steps) {
    if (!step.outcome.ok || step.action.action !== 'click') continue;
    const target = targetOf(step);
    if (!target || (target.role !== 'link' && target.role !== 'button') || !isSpelledName(target.name)) continue;
    const key = `${pathOf(step.url)}\u0000${target.selector}`;
    const group = groups.get(key) ?? { steps: [], target };
    group.steps.push(step.index);
    groups.set(key, group);
  }
  return [...groups.values()].map((g) =>
    signal('spelled_name', g.steps, `${label(g.target)} has a name spelled out one letter at a time (${g.target.selector})`, g.target),
  );
}

/** True when a name is one run of words said two or more times over ("Shop Shop", "Read more read more"), ignoring case and spacing. */
export function isRepeatedName(name: string): boolean {
  const words = name.toLowerCase().split(/\s+/).filter(Boolean);
  const n = words.length;
  for (let unit = 1; unit <= n / 2; unit++) {
    if (n % unit !== 0) continue;
    const head = words.slice(0, unit);
    if (!head.some((w) => /[\p{L}\p{N}]/u.test(w))) continue;
    if (words.every((w, i) => w === head[i % unit])) return true;
  }
  return false;
}

/**
 * A link or button was clicked although its name says the same words twice or more ("Shop Shop"), typically
 * visible text and hidden text both left in the name, so a screen reader reads it out again and again and
 * a voice command has to repeat it (WCAG 2.4.6, 2.5.3). One signal per element and page, listing every
 * click on it. Steps that failed to run are not counted.
 */
export function detectRepeatedNames(session: Trajectory): FrictionSignal[] {
  const groups = new Map<string, { steps: number[]; target: SignalTarget }>();
  for (const step of session.steps) {
    if (!step.outcome.ok || step.action.action !== 'click') continue;
    const target = targetOf(step);
    if (!target || (target.role !== 'link' && target.role !== 'button') || !isRepeatedName(target.name)) continue;
    const key = `${pathOf(step.url)}\u0000${target.selector}`;
    const group = groups.get(key) ?? { steps: [], target };
    group.steps.push(step.index);
    groups.set(key, group);
  }
  return [...groups.values()].map((g) =>
    signal('repeated_name', g.steps, `${label(g.target)} has a name that repeats the same words (${g.target.selector})`, g.target),
  );
}

/** Fewest words and letters a name needs before being in capitals counts as shouting. */
export const SHOUTING_NAME_MIN_WORDS = 3;
export const SHOUTING_NAME_MIN_LETTERS = 12;

/** True when a name of at least {@link SHOUTING_NAME_MIN_WORDS} words and {@link SHOUTING_NAME_MIN_LETTERS} letters has no lowercase letter ("SUBSCRIBE TO OUR NEWSLETTER TODAY"). */
export function isShoutingName(name: string): boolean {
  const words = name.split(/\s+/).filter((w) => /\p{L}/u.test(w));
  if (words.length < SHOUTING_NAME_MIN_WORDS) return false;
  const letters = name.match(/\p{L}/gu) ?? [];
  if (letters.length < SHOUTING_NAME_MIN_LETTERS) return false;
  return letters.every((l) => l === l.toUpperCase()) && letters.some((l) => l !== l.toLowerCase());
}

/**
 * A link or button was clicked although its name is a whole sentence in capitals ("SUBSCRIBE TO OUR
 * NEWSLETTER TODAY"), which is harder to read, is often spelled out letter by letter by screen readers
 * and reads as shouting (WCAG 3.1.5 advisory, 2.4.6). Short labels such as "SIGN IN" and initialisms
 * are left alone, and capitals applied in CSS leave the name intact and are not flagged. One signal per
 * element and page, listing every click on it. Steps that failed to run are not counted.
 */
export function detectShoutingNames(session: Trajectory): FrictionSignal[] {
  const groups = new Map<string, { steps: number[]; target: SignalTarget }>();
  for (const step of session.steps) {
    if (!step.outcome.ok || step.action.action !== 'click') continue;
    const target = targetOf(step);
    if (!target || (target.role !== 'link' && target.role !== 'button') || !isShoutingName(target.name)) continue;
    const key = `${pathOf(step.url)}\u0000${target.selector}`;
    const group = groups.get(key) ?? { steps: [], target };
    group.steps.push(step.index);
    groups.set(key, group);
  }
  return [...groups.values()].map((g) =>
    signal('shouting_name', g.steps, `${label(g.target)} has a name written entirely in capitals (${g.target.selector})`, g.target),
  );
}

/**
 * A person tried to type into or choose from a field the page had locked (`disabled`, `aria-disabled`
 * or `readonly`), usually a value that looks editable but is not, or one that unlocks only after a
 * step the page never explains. One signal per element and page, listing every attempt. Unlike the
 * other detectors it counts steps that failed to run, because the browser refusing to edit a locked
 * field is the evidence, not noise.
 */
export function detectLockedFields(session: Trajectory): FrictionSignal[] {
  const groups = new Map<string, { steps: number[]; target: SignalTarget; why: string }>();
  for (const step of session.steps) {
    const action = step.action;
    if (action.action !== 'type' && action.action !== 'select') continue;
    const mark = step.marks.find((m) => m.mark === action.mark);
    if (!mark || !FIELD_ROLES.has(mark.role)) continue;
    const why = mark.state.disabled === true ? 'disabled' : mark.state.readonly === true ? 'read-only' : undefined;
    if (why === undefined) continue;
    const key = `${pathOf(step.url)}\u0000${mark.selector}`;
    const group = groups.get(key) ?? { steps: [], target: { role: mark.role, name: mark.name, selector: mark.selector }, why };
    group.steps.push(step.index);
    groups.set(key, group);
  }
  return [...groups.values()].map((g) =>
    signal('locked_field', g.steps, `${label(g.target)} is ${g.why} but was edited (${g.target.selector})`, g.target),
  );
}

/** Roles of controls that switch between two states when clicked. */
const TOGGLE_ROLES = new Set(['checkbox', 'switch']);

/** How many times a checkbox or switch is flipped on one page before it counts as a signal. */
const TOGGLE_FLIPS = 3;

/**
 * A checkbox or switch was flipped three or more times on one page: the person could not tell which
 * state it was in or what it did, or flipped it back and forth to see what changed. One signal per
 * element and page, listing every click. Clicks that failed to run are not counted; they are
 * reported as invalid actions on their own.
 */
export function detectToggleFlips(session: Trajectory): FrictionSignal[] {
  const groups = new Map<string, { steps: number[]; target: SignalTarget }>();
  for (const step of session.steps) {
    if (!step.outcome.ok || step.action.action !== 'click') continue;
    const target = targetOf(step);
    if (!target || !TOGGLE_ROLES.has(target.role)) continue;
    const key = `${pathOf(step.url)}\u0000${target.selector}`;
    const group = groups.get(key) ?? { steps: [], target };
    group.steps.push(step.index);
    groups.set(key, group);
  }
  return [...groups.values()]
    .filter((g) => g.steps.length >= TOGGLE_FLIPS)
    .map((g) => signal('toggle_flip', g.steps, `${label(g.target)} was flipped ${String(g.steps.length)} times (${g.target.selector})`, g.target));
}

/**
 * A control that announces a state (a checkbox or switch with `checked`, or any control with
 * `expanded`) was clicked and looked exactly as before on the next step of the same page: it did not
 * toggle, so the person cannot tell whether the click registered (WCAG 4.1.2, 3.2.2). Radio buttons are
 * left alone because clicking the selected one legitimately changes nothing. The follow-up is the next
 * step on the same page that still shows the element; a click on the last step, a step that failed to
 * run and a click that left the page cannot be judged and are not counted. One signal per element and
 * page, listing every click.
 */
export function detectStuckToggles(session: Trajectory): FrictionSignal[] {
  const groups = new Map<string, { steps: number[]; target: SignalTarget; state: string }>();
  const { steps } = session;
  for (let i = 0; i + 1 < steps.length; i++) {
    const step = steps[i];
    const next = steps[i + 1];
    if (!step || !next || !step.outcome.ok || step.action.action !== 'click' || pathOf(step.url) !== pathOf(next.url)) continue;
    const action = step.action;
    const before = step.marks.find((m) => m.mark === action.mark);
    if (!before || before.role === 'radio' || before.state.disabled === true) continue;
    const after = next.marks.find((m) => m.selector === before.selector);
    if (!after) continue;
    const field = before.state.checked !== undefined ? 'checked' : before.state.expanded !== undefined ? 'expanded' : undefined;
    if (field === undefined || before.state[field] === undefined || before.state[field] !== after.state[field]) continue;
    const key = `${pathOf(step.url)}\u0000${before.selector}`;
    const group = groups.get(key) ?? {
      steps: [],
      target: { role: before.role, name: before.name, selector: before.selector },
      state: `${field === 'checked' ? 'checked' : 'expanded'}=${String(before.state[field])}`,
    };
    group.steps.push(step.index);
    groups.set(key, group);
  }
  return [...groups.values()].map((g) =>
    signal('stuck_toggle', g.steps, `${label(g.target)} did not change state when clicked (${g.state}, ${g.target.selector})`, g.target),
  );
}

/**
 * A click landed on an element that has no role: a `div` or `span` made clickable with a handler
 * or a tabindex. Assistive technology announces it as plain text, not as something to operate,
 * and it has no keyboard behaviour of its own (WCAG 4.1.2, 2.1.1). One signal per element and
 * page, listing every click on it. Elements that are not clickable, and clicks on controls with a
 * role of their own, are never flagged, and steps that failed to run are not counted.
 */
export function detectNoRole(session: Trajectory): FrictionSignal[] {
  const groups = new Map<string, { steps: number[]; target: SignalTarget }>();
  for (const step of session.steps) {
    if (!step.outcome.ok || step.action.action !== 'click') continue;
    const target = targetOf(step);
    if (target?.role !== 'generic') continue;
    const key = `${pathOf(step.url)}\u0000${target.selector}`;
    const group = groups.get(key) ?? { steps: [], target };
    group.steps.push(step.index);
    groups.set(key, group);
  }
  return [...groups.values()].map((g) =>
    signal('no_role', g.steps, `${label(g.target)} is clickable but has no role (${g.target.selector})`, g.target),
  );
}

/** An `href` that goes nowhere: empty, a bare fragment, or a `javascript:` URL. */
export function isEmptyHref(href: string | undefined): boolean {
  if (href === undefined) return false;
  const value = href.trim().toLowerCase();
  return value === '' || value === '#' || value.startsWith('javascript:');
}

/**
 * A click landed on a link whose `href` goes nowhere: empty, a bare `#`, or a `javascript:` URL.
 * Such a link is a button in disguise: it announces itself as a link, "open in new tab" and
 * copying the address do nothing, and the behaviour behind it is a script that may not run
 * (WCAG 4.1.2, 2.4.4). One signal per element and page, listing every click on it. Links with
 * a real address, including a fragment that names an element (`#pricing`), are never flagged, and
 * steps that failed to run are not counted.
 */
export function detectEmptyLinks(session: Trajectory): FrictionSignal[] {
  const groups = new Map<string, { steps: number[]; target: SignalTarget; href: string }>();
  for (const step of session.steps) {
    if (!step.outcome.ok || step.action.action !== 'click') continue;
    const action = step.action;
    const mark = step.marks.find((m) => m.mark === action.mark);
    if (mark?.role !== 'link' || !isEmptyHref(mark.href)) continue;
    const key = `${pathOf(step.url)}\u0000${mark.selector}`;
    const group = groups.get(key) ?? {
      steps: [],
      target: { role: mark.role, name: mark.name, selector: mark.selector },
      href: mark.href ?? '',
    };
    group.steps.push(step.index);
    groups.set(key, group);
  }
  return [...groups.values()].map((g) =>
    signal('empty_link', g.steps, `${label(g.target)} links to ${JSON.stringify(g.href)}, which goes nowhere (${g.target.selector})`, g.target),
  );
}

/** File types a link can lead to, with the words that announce each one in the link text. */
const FILE_TYPES: Readonly<Record<string, readonly string[]>> = {
  pdf: ['pdf'],
  doc: ['doc', 'word'],
  docx: ['doc', 'word'],
  xls: ['xls', 'excel', 'spreadsheet'],
  xlsx: ['xls', 'excel', 'spreadsheet'],
  csv: ['csv', 'spreadsheet'],
  ppt: ['ppt', 'powerpoint', 'slides'],
  pptx: ['ppt', 'powerpoint', 'slides'],
  zip: ['zip', 'archive'],
};

/**
 * The file type a link's `href` points at when it is a document or archive (`pdf`, `docx`, `xlsx`,
 * `pptx`, `csv`, `zip`, ...) that the text of the link does not announce; `undefined` for an
 * ordinary page link, a file the text names ("Annual report (PDF)", "Download the Excel sheet") or
 * a text that says it is a download.
 */
export function unannouncedFileType(href: string | undefined, name: string): string | undefined {
  if (!href) return undefined;
  let pathname: string;
  try {
    pathname = new URL(href, 'http://localhost/').pathname;
  } catch {
    return undefined;
  }
  const extension = /\.([A-Za-z0-9]+)$/.exec(pathname)?.[1]?.toLowerCase();
  const words = extension === undefined ? undefined : FILE_TYPES[extension];
  if (extension === undefined || words === undefined) return undefined;
  const text = normaliseLinkText(name).split(' ');
  if (text.includes('download') || text.includes('file') || words.some((word) => text.includes(word))) return undefined;
  return extension;
}

/**
 * A click landed on a link to a document or archive (PDF, Word, Excel, PowerPoint, CSV, ZIP) whose
 * text does not say so. The person expects a page, gets a download or a viewer, and cannot choose
 * to skip a large file or know which program is needed (WCAG 2.4.4, technique G201). One signal per
 * element and page, listing every click. Links whose text names the type or says "download", and
 * steps that failed to run, are not counted.
 */
export function detectUnannouncedFiles(session: Trajectory): FrictionSignal[] {
  const groups = new Map<string, { steps: number[]; target: SignalTarget; type: string }>();
  for (const step of session.steps) {
    if (!step.outcome.ok || step.action.action !== 'click') continue;
    const action = step.action;
    const mark = step.marks.find((m) => m.mark === action.mark);
    if (mark?.role !== 'link') continue;
    const type = unannouncedFileType(mark.href, mark.name);
    if (type === undefined) continue;
    const key = `${pathOf(step.url)}\u0000${mark.selector}`;
    const group = groups.get(key) ?? { steps: [], target: { role: mark.role, name: mark.name, selector: mark.selector }, type };
    group.steps.push(step.index);
    groups.set(key, group);
  }
  return [...groups.values()].map((g) =>
    signal('unannounced_file', g.steps, `${label(g.target)} opens a .${g.type} file without saying so (${g.target.selector})`, g.target),
  );
}

/** Words that tell a reader a link opens somewhere new, compared against the normalised link text. */
const NEW_WINDOW_WORDS = ['window', 'tab', 'popup', 'external'];

/**
 * True when the text of a link says it opens in a new window or tab ("Terms (opens in a new tab)",
 * "External link", "New window"), the warning WCAG technique G201 asks for.
 */
export function announcesNewWindow(name: string): boolean {
  const text = normaliseLinkText(name).split(' ');
  return NEW_WINDOW_WORDS.some((word) => text.includes(word)) || (text.includes('new') && text.includes('opens'));
}

/**
 * A click landed on a link that opens in a new window or tab (`target="_blank"`) without the link
 * text saying so. The person loses the back button, may not notice the new context and has to find
 * their way back (WCAG 3.2.5, technique G201). One signal per element and page, listing every
 * click. Links whose text announces the new window and steps that failed to run are not counted.
 */
export function detectNewWindows(session: Trajectory): FrictionSignal[] {
  const groups = new Map<string, { steps: number[]; target: SignalTarget }>();
  for (const step of session.steps) {
    if (!step.outcome.ok || step.action.action !== 'click') continue;
    const action = step.action;
    const mark = step.marks.find((m) => m.mark === action.mark);
    if (mark?.role !== 'link' || mark.newWindow !== true || announcesNewWindow(mark.name)) continue;
    const key = `${pathOf(step.url)}\u0000${mark.selector}`;
    const group = groups.get(key) ?? { steps: [], target: { role: mark.role, name: mark.name, selector: mark.selector } };
    group.steps.push(step.index);
    groups.set(key, group);
  }
  return [...groups.values()].map((g) =>
    signal('new_window', g.steps, `${label(g.target)} opens in a new window without saying so (${g.target.selector})`, g.target),
  );
}

/** Button names that describe the control instead of what it does, compared after normalising (see `isVagueButtonName`). */
const VAGUE_BUTTON_NAMES = new Set(['button', 'a button', 'click', 'click here', 'tap here', 'press', 'press here', 'here', 'untitled', 'submit button', 'push']);

/** True when a button's name is a stock phrase such as "click here" or "button" that says nothing about its action. */
export function isVagueButtonName(name: string): boolean {
  return VAGUE_BUTTON_NAMES.has(normaliseLinkText(name));
}

/**
 * A button was clicked although its name ("Click here", "Button") says nothing about what it does,
 * so a screen-reader user listing the controls cannot tell it from any other (WCAG 2.4.6). One
 * signal per element and page, listing every click on it. Only buttons count, only the button's
 * own name is read, and common but meaningful labels such as "Submit" or "OK" are left alone, so
 * the weight is low.
 */
export function detectVagueButtons(session: Trajectory): FrictionSignal[] {
  const groups = new Map<string, { steps: number[]; target: SignalTarget }>();
  for (const step of session.steps) {
    if (!step.outcome.ok || step.action.action !== 'click') continue;
    const target = targetOf(step);
    if (target?.role !== 'button' || !isVagueButtonName(target.name)) continue;
    const key = `${pathOf(step.url)}\u0000${target.selector}`;
    const group = groups.get(key) ?? { steps: [], target };
    group.steps.push(step.index);
    groups.set(key, group);
  }
  return [...groups.values()].map((g) =>
    signal('vague_button', g.steps, `${label(g.target)} does not say what it does (${g.target.selector})`, g.target),
  );
}

/** Field names that describe the control instead of what to enter, compared after normalising (see `isVagueFieldName`). */
const VAGUE_FIELD_NAMES = new Set([
  'field', 'input', 'text', 'text field', 'text box', 'textbox', 'text input', 'input field', 'input box', 'edit', 'edit field',
  'enter text', 'enter text here', 'enter here', 'type here', 'type something', 'write here', 'untitled', 'dropdown', 'drop down',
  'select', 'select box', 'combobox', 'combo box', 'list', 'listbox', 'number', 'value',
]);

/** True when a field's name is a stock phrase such as "text field" or "type here" that does not say what to enter. */
export function isVagueFieldName(name: string): boolean {
  return VAGUE_FIELD_NAMES.has(normaliseLinkText(name));
}

/**
 * A person typed into or chose from a field whose name ("Input", "Type here") says nothing about what
 * belongs in it, so a screen-reader user listing the form fields cannot tell it from any other and the
 * label gives no hint what to enter (WCAG 2.4.6, 3.3.2). Fields with no name at all are `unlabeled`
 * instead. One signal per field and page, listing every entry. Only fields count, steps that failed to run
 * are not counted, and the weight is low because a few of these names can be right for the page.
 */
export function detectVagueFields(session: Trajectory): FrictionSignal[] {
  const groups = new Map<string, { steps: number[]; target: SignalTarget }>();
  for (const step of session.steps) {
    if (!step.outcome.ok || (step.action.action !== 'type' && step.action.action !== 'select')) continue;
    const target = targetOf(step);
    if (!target || !FIELD_ROLES.has(target.role) || !isVagueFieldName(target.name)) continue;
    const key = `${pathOf(step.url)}\u0000${target.selector}`;
    const group = groups.get(key) ?? { steps: [], target };
    group.steps.push(step.index);
    groups.set(key, group);
  }
  return [...groups.values()].map((g) =>
    signal('vague_field', g.steps, `${label(g.target)} does not say what to enter (${g.target.selector})`, g.target),
  );
}

/** Page titles that name nothing about the page, compared after normalising (see `isVagueTitle`). */
const VAGUE_TITLES = new Set([
  'untitled', 'untitled document', 'untitled page', 'document', 'new document', 'new page', 'new tab', 'page', 'a page', 'page title',
  'title', 'your title here', 'my page', 'my website', 'my site', 'website', 'web page', 'webpage', 'site', 'home page', 'index', 'index html',
  'default page', 'test', 'test page', 'localhost', 'app', 'react app', 'vite app', 'vite react ts', 'vite react', 'loading', 'redirecting',
]);

/** True when a page title is blank, a stock phrase such as "Untitled" or "React App", or just the page's own address. */
export function isVagueTitle(title: string, url: string): boolean {
  const text = normaliseLinkText(title);
  if (text === '' || VAGUE_TITLES.has(text)) return true;
  try {
    const parsed = new URL(url);
    const address = [parsed.href, `${parsed.host}${parsed.pathname}`, `${parsed.host}${parsed.pathname}${parsed.search}`, parsed.host, parsed.hostname];
    return address.some((a) => normaliseLinkText(a) === text);
  } catch {
    return normaliseLinkText(url) === text;
  }
}

/**
 * A page the person acted on has a title that tells them nothing: it is empty, a stock phrase
 * ("Untitled", "React App") or just the address. The title is what a screen reader announces when
 * the page loads and what browser tabs, history and bookmarks list, so a blank or generic one
 * leaves people unsure which page they are on (WCAG 2.4.2). One signal per page path, listing
 * every step on it; the page is judged by the first title seen on it, and steps that failed to run
 * are not counted. The weight is low because a title cannot say whether a generic name is right
 * for the site.
 */
export function detectVagueTitles(session: Trajectory): FrictionSignal[] {
  const pages = new Map<string, { steps: number[]; title: string; vague: boolean }>();
  for (const step of session.steps) {
    if (!step.outcome.ok) continue;
    const key = pathOf(step.url);
    const page = pages.get(key) ?? { steps: [], title: step.title, vague: isVagueTitle(step.title, step.url) };
    page.steps.push(step.index);
    pages.set(key, page);
  }
  return [...pages.entries()]
    .filter(([, page]) => page.vague)
    .map(([path, page]) => signal('vague_title', page.steps, page.title.trim() === '' ? `page ${path} has no title` : `page ${path} is titled "${page.title.trim()}", which does not say what it is`));
}

/**
 * Two pages the person acted on carry the same title, so tabs, history and the announcement on
 * load cannot tell them apart (WCAG 2.4.2). Every such page gets one signal listing its own steps
 * and naming the other pages. Pages are told apart by path; the first title seen on a page is the
 * one compared, case and spacing are ignored, steps that failed to run are not counted, and blank
 * or stock titles are left to `vague_title`.
 */
export function detectSharedTitles(session: Trajectory): FrictionSignal[] {
  const pages = new Map<string, { steps: number[]; title: string; url: string }>();
  for (const step of session.steps) {
    if (!step.outcome.ok) continue;
    const key = pathOf(step.url);
    const page = pages.get(key) ?? { steps: [], title: step.title.trim(), url: step.url };
    page.steps.push(step.index);
    pages.set(key, page);
  }
  const byTitle = new Map<string, string[]>();
  for (const [path, page] of pages) {
    if (isVagueTitle(page.title, page.url)) continue;
    const key = normaliseLinkText(page.title);
    byTitle.set(key, [...(byTitle.get(key) ?? []), path]);
  }
  const found: FrictionSignal[] = [];
  for (const [path, page] of pages) {
    const others = (byTitle.get(normaliseLinkText(page.title)) ?? []).filter((other) => other !== path);
    if (others.length === 0 || isVagueTitle(page.title, page.url)) continue;
    found.push(signal('shared_title', page.steps, `page ${path} has the same title "${page.title}" as ${others.join(', ')}`));
  }
  return found;
}

/**
 * A click landed on a control that was disabled, so the person tried something the page had
 * switched off, most often a submit button that gives no reason it is unavailable. It is reported
 * instead of `dead_click`, never as well. One signal per element and page, listing every click.
 */
export function detectDisabledClicks(session: Trajectory): FrictionSignal[] {
  const groups = new Map<string, { steps: number[]; target: SignalTarget }>();
  for (const step of session.steps) {
    if (!step.outcome.ok || !isDisabledTarget(step)) continue;
    const target = targetOf(step);
    if (!target) continue;
    const key = `${pathOf(step.url)}\u0000${target.selector}`;
    const group = groups.get(key) ?? { steps: [], target };
    group.steps.push(step.index);
    groups.set(key, group);
  }
  return [...groups.values()].map((g) =>
    signal('disabled_click', g.steps, `${label(g.target)} was clicked while disabled (${g.target.selector})`, g.target),
  );
}

/**
 * A button was clicked while required fields on the page were still empty and nothing visible
 * happened: the form refused silently, with no message saying which field is missing (WCAG 3.3.1).
 * A click that produced a validation message is the page doing its job and is not flagged. It is
 * reported instead of `dead_click`, never as well. One signal per button and page, listing every
 * click and naming up to three of the empty fields.
 */
export function detectSilentValidations(session: Trajectory): FrictionSignal[] {
  const groups = new Map<string, { steps: number[]; target: SignalTarget; missing: string[] }>();
  for (const step of session.steps) {
    if (!step.outcome.ok || step.action.action !== 'click' || step.effect?.kind !== 'none' || isDisabledTarget(step) || !isButtonTarget(step)) continue;
    const missing = emptyRequiredFields(step);
    const target = targetOf(step);
    if (missing.length === 0 || !target) continue;
    const key = `${pathOf(step.url)}\u0000${target.selector}`;
    const group = groups.get(key) ?? { steps: [], target, missing: missing.map((m) => m.name || m.role) };
    group.steps.push(step.index);
    groups.set(key, group);
  }
  return [...groups.values()].map((g) => {
    const names = g.missing.slice(0, 3).map((n) => `"${n}"`).join(', ');
    const more = g.missing.length > 3 ? ` and ${String(g.missing.length - 3)} more` : '';
    return signal('silent_validation', g.steps, `${label(g.target)} was clicked with required ${names}${more} empty and gave no message (${g.target.selector})`, g.target);
  });
}

/**
 * A field was typed into repeatedly and the page kept it marked invalid (`aria-invalid`) after each
 * entry without ever saying what is wrong: no validation message appeared with those entries
 * (WCAG 3.3.1, 3.3.3). The person is left guessing the format. An entry counts when the next step,
 * on the same page, shows the same field still invalid and the entry produced no message. One
 * signal per field and page, listing every such entry, once there are at least two. Entries that
 * failed to run are not counted.
 */
export function detectUnexplainedInvalid(session: Trajectory): FrictionSignal[] {
  const groups = new Map<string, { steps: number[]; target: SignalTarget }>();
  session.steps.forEach((step, at) => {
    if (step.action.action !== 'type' || !step.outcome.ok) return;
    if ((step.effect?.messages.length ?? 0) > 0) return;
    const target = targetOf(step);
    const next = session.steps[at + 1];
    if (!target || !next || pathOf(next.url) !== pathOf(step.url)) return;
    if (next.marks.find((m) => m.selector === target.selector)?.state.invalid !== true) return;
    const key = `${pathOf(step.url)}\u0000${target.selector}`;
    const group = groups.get(key) ?? { steps: [], target };
    group.steps.push(step.index);
    groups.set(key, group);
  });
  return [...groups.values()]
    .filter((g) => g.steps.length >= 2)
    .map((g) => signal('unexplained_invalid', g.steps, `${label(g.target)} was entered ${String(g.steps.length)} times and stayed invalid without saying why (${g.target.selector})`, g.target));
}

/** True when a field's accessible name already says it is required ("required", "mandatory" or an asterisk). */
export function namesRequirement(name: string): boolean {
  return /\brequired\b|\bmandatory\b|\*/i.test(name);
}

/**
 * A field was only found to be required after a click: the next step on the same page shows it
 * marked invalid although, on the step of the click, it carried neither `required` / `aria-required`
 * nor a name that says so ("required", "mandatory", an asterisk) (WCAG 3.3.2). The person learns the
 * rule by failing it. One signal per field and page, listing every such click.
 */
export function detectUnmarkedRequired(session: Trajectory): FrictionSignal[] {
  const groups = new Map<string, { steps: number[]; target: SignalTarget }>();
  session.steps.forEach((step, at) => {
    if (step.action.action !== 'click' || !step.outcome.ok) return;
    const next = session.steps[at + 1];
    if (!next || pathOf(next.url) !== pathOf(step.url)) return;
    for (const after of next.marks) {
      if (after.state.invalid !== true || !after.selector) continue;
      const before = step.marks.find((m) => m.selector === after.selector);
      if (!before || before.state.invalid === true || before.state.required === true || before.state.disabled === true) continue;
      if (namesRequirement(before.name)) continue;
      const key = `${pathOf(step.url)}\u0000${before.selector}`;
      const group = groups.get(key) ?? { steps: [], target: { role: before.role, name: before.name, selector: before.selector } };
      group.steps.push(step.index);
      groups.set(key, group);
    }
  });
  return [...groups.values()].map((g) => signal('unmarked_required', g.steps, `${label(g.target)} turned out to be required only after a click, and nothing marked it as required (${g.target.selector})`, g.target));
}

/**
 * Text that was typed into a field is gone: a later step on the same page shows the field empty
 * although the person never cleared it (an entry of empty text) or typed into it again. Reloading
 * a form, a validation round trip or a controlled input that resets itself all do this, and the
 * person has to retype everything. Password fields never record a value, so they are not judged.
 * One signal per field and page, listing each typing step and the step that found the field empty.
 */
export function detectLostInput(session: Trajectory): FrictionSignal[] {
  const groups = new Map<string, { steps: Set<number>; target: SignalTarget }>();
  session.steps.forEach((typed, at) => {
    const action = typed.action;
    if (action.action !== 'type' || !typed.outcome.ok || action.text.trim() === '') return;
    const target = targetOf(typed);
    if (!target) return;
    const page = pathOf(typed.url);
    for (const later of session.steps.slice(at + 1)) {
      if (pathOf(later.url) !== page) return;
      const mark = later.marks.find((m) => m.selector === target.selector);
      if (!mark || mark.state.disabled === true || mark.state.readonly === true) continue;
      if (mark.state.value?.trim() === '') {
        const key = `${page}\u0000${target.selector}`;
        const group = groups.get(key) ?? { steps: new Set<number>(), target };
        group.steps.add(typed.index).add(later.index);
        groups.set(key, group);
        return;
      }
      const a = later.action;
      if (a.action === 'type' && later.marks.find((m) => m.mark === a.mark)?.selector === target.selector) return;
    }
  });
  return [...groups.values()].map((g) => {
    const steps = [...g.steps].sort((a, b) => a - b);
    return signal('lost_input', steps, `${label(g.target)} was emptied after it was typed into, so the entry was lost (${g.target.selector})`, g.target);
  });
}

/** Letters and digits only, lower-cased: what survives when a field merely reformats an entry (a phone mask, capitals). */
function significant(text: string): string {
  return text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
}

/** A value shortened for a message, so one pasted paragraph does not fill a finding. */
function excerpt(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > 40 ? `${flat.slice(0, 39)}…` : flat;
}

/**
 * A field keeps something other than what was typed: the step after a successful entry shows a value whose letters and
 * digits differ from the text (a length limit that cuts it off, a field that rewrites or filters what it is given).
 * Reformatting that keeps every letter and digit, such as a phone mask or capitals, is not judged, and neither is an
 * emptied field (that is `lost_input`), a value that is not recorded, a locked field or a change of page. One signal
 * per field and page, listing each typing step and the step that showed the different value.
 */
export function detectAlteredInput(session: Trajectory): FrictionSignal[] {
  const groups = new Map<string, { steps: Set<number>; target: SignalTarget; typed: string; kept: string }>();
  session.steps.forEach((typed, at) => {
    const action = typed.action;
    if (action.action !== 'type' || !typed.outcome.ok) return;
    const text = action.text.endsWith('\n') ? action.text.slice(0, -1) : action.text;
    const target = targetOf(typed);
    const next = session.steps[at + 1];
    if (!target || !next || text.trim() === '' || pathOf(next.url) !== pathOf(typed.url)) return;
    const mark = next.marks.find((m) => m.selector === target.selector);
    const value = mark?.state.value;
    if (!mark || value === undefined || value.trim() === '' || mark.state.disabled === true || mark.state.readonly === true) return;
    if (significant(value) === significant(text)) return;
    const key = `${pathOf(typed.url)}\u0000${target.selector}`;
    const group = groups.get(key) ?? { steps: new Set<number>(), target, typed: text, kept: value };
    group.steps.add(typed.index).add(next.index);
    groups.set(key, group);
  });
  return [...groups.values()].map((g) => {
    const steps = [...g.steps].sort((a, b) => a - b);
    return signal('altered_input', steps, `${label(g.target)} did not keep what was typed: entered "${excerpt(g.typed)}", the field shows "${excerpt(g.kept)}" (${g.target.selector})`, g.target);
  });
}

/**
 * A dropdown choice did not stick: the person chose an option, yet the next step on the same page shows the dropdown
 * with the value it had before, so the page undid the choice (a script that resets it, a form that re-renders). Only a
 * choice that really changes the dropdown can be judged: the option must differ from the value shown before (compared
 * by letters and digits, so a case change is not a difference), and both steps must record a value. Failed choices,
 * locked dropdowns and a change of page are not judged. One signal per dropdown and page, listing each choosing step
 * and the step that showed the old value. An option given by its internal value instead of its label can look like a
 * different choice from the label it already shows; that rare case is flagged too.
 */
export function detectRevertedChoices(session: Trajectory): FrictionSignal[] {
  const groups = new Map<string, { steps: Set<number>; target: SignalTarget; option: string; kept: string }>();
  session.steps.forEach((chosen, at) => {
    const action = chosen.action;
    if (action.action !== 'select' || !chosen.outcome.ok) return;
    const target = targetOf(chosen);
    const next = session.steps[at + 1];
    if (!target || !next || pathOf(next.url) !== pathOf(chosen.url)) return;
    const before = chosen.marks.find((m) => m.mark === action.mark);
    const after = next.marks.find((m) => m.selector === target.selector);
    if (!before || !after || before.state.disabled === true || before.state.readonly === true) return;
    const was = before.state.value;
    const now = after.state.value;
    if (was === undefined || now === undefined || was.trim() === '') return;
    if (significant(now) !== significant(was) || significant(action.option) === significant(was)) return;
    const key = `${pathOf(chosen.url)}\u0000${target.selector}`;
    const group = groups.get(key) ?? { steps: new Set<number>(), target, option: action.option, kept: now };
    group.steps.add(chosen.index).add(next.index);
    groups.set(key, group);
  });
  return [...groups.values()].map((g) => {
    const steps = [...g.steps].sort((a, b) => a - b);
    return signal('reverted_choice', steps, `${label(g.target)} went back to "${excerpt(g.kept)}" after "${excerpt(g.option)}" was chosen (${g.target.selector})`, g.target);
  });
}

/** Roles whose size does not matter: a link in running text is exempt from the minimum target size. */
const INLINE_ROLES = new Set(['link']);

/**
 * A touch persona tapped a control smaller than the minimum target size (WCAG 2.5.8, 24 by 24 CSS
 * pixels) in either dimension. One signal per element and page, listing every tap on it. Sessions
 * of pointer personas are never flagged: a mouse is precise enough, and recordings made before the
 * session said whether it used touch have no answer, so they are left alone.
 */
export function detectSmallTargets(session: Trajectory, options: DetectorOptions = DEFAULT_DETECTOR_OPTIONS): FrictionSignal[] {
  if (session.touch !== true) return [];
  const groups = new Map<string, { steps: number[]; target: SignalTarget; width: number; height: number }>();
  for (const step of session.steps) {
    const a = step.action;
    if (a.action !== 'click' && a.action !== 'type' && a.action !== 'select') continue;
    const mark = step.marks.find((m) => m.mark === a.mark);
    if (!mark || INLINE_ROLES.has(mark.role)) continue;
    const { w, h } = mark.box;
    if (w <= 0 || h <= 0 || Math.min(w, h) >= options.minTargetSize) continue;
    const key = `${pathOf(step.url)}\u0000${mark.selector}`;
    const group = groups.get(key) ?? { steps: [], target: { role: mark.role, name: mark.name, selector: mark.selector }, width: w, height: h };
    group.steps.push(step.index);
    groups.set(key, group);
  }
  return [...groups.values()].map((g) =>
    signal(
      'small_target',
      g.steps,
      `${label(g.target)} is ${String(Math.round(g.width))}x${String(Math.round(g.height))}px, below the ${String(options.minTargetSize)}px minimum for touch`,
      g.target,
    ),
  );
}

/** The session ended by giving up or by running out of budget. */
export function detectGiveUp(session: Trajectory): FrictionSignal[] {
  const last = session.steps[session.steps.length - 1];
  const gaveUp = session.status === 'gave_up' || session.status === 'budget' || last?.action.action === 'give_up';
  if (!gaveUp) return [];
  const why = session.status === 'budget' ? 'ran out of budget' : 'gave up';
  const reason = session.endReason ? `: ${session.endReason}` : '';
  return [signal('give_up', last ? [last.index] : [], `${why}${reason}`)];
}

/** Every signal for one session, ordered by the first step involved. */
export function detectSignals(session: Trajectory, options: Partial<DetectorOptions> = {}): FrictionSignal[] {
  const o = { ...DEFAULT_DETECTOR_OPTIONS, ...options };
  return [
    ...detectDeadClicks(session),
    ...detectRageClicks(session, o),
    ...detectBacktracks(session),
    ...detectLoops(session, o),
    ...detectScrollThrash(session, o),
    ...detectErrorRepeats(session),
    ...detectDwell(session, o),
    ...detectRetypes(session, o),
    ...detectUnlabeled(session),
    ...detectVagueLinks(session),
    ...detectAmbiguousLinks(session),
    ...detectAmbiguousButtons(session),
    ...detectVagueButtons(session),
    ...detectVagueFields(session),
    ...detectVagueTitles(session),
    ...detectSharedTitles(session),
    ...detectAmbiguousFields(session),
    ...detectAmbiguousChoices(session),
    ...detectVagueChoices(session),
    ...detectFilenameNames(session),
    ...detectUrlNames(session),
    ...detectSymbolNames(session),
    ...detectLongNames(session),
    ...detectTruncatedNames(session),
    ...detectSpelledNames(session),
    ...detectRepeatedNames(session),
    ...detectShoutingNames(session),
    ...detectLockedFields(session),
    ...detectToggleFlips(session),
    ...detectStuckToggles(session),
    ...detectNoRole(session),
    ...detectEmptyLinks(session),
    ...detectUnannouncedFiles(session),
    ...detectNewWindows(session),
    ...detectDisabledClicks(session),
    ...detectSilentValidations(session),
    ...detectUnexplainedInvalid(session),
    ...detectUnmarkedRequired(session),
    ...detectLostInput(session),
    ...detectAlteredInput(session),
    ...detectRevertedChoices(session),
    ...detectNoFocusIndicator(session),
    ...detectLowContrast(session, o),
    ...detectSmallTargets(session, o),
    ...detectGiveUp(session),
  ].sort((a, b) => (a.steps[0] ?? 0) - (b.steps[0] ?? 0) || a.kind.localeCompare(b.kind));
}

/** Count of signals by kind, e.g. for a session list. */
export function countSignals(signals: readonly FrictionSignal[]): Partial<Record<SignalKind, number>> {
  const counts: Partial<Record<SignalKind, number>> = {};
  for (const s of signals) counts[s.kind] = (counts[s.kind] ?? 0) + 1;
  return counts;
}
