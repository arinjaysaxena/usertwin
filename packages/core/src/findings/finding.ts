import type { DetectorOptions, FrictionSignal, SignalKind } from '../signals/detectors.js';
import { SIGNAL_WEIGHTS } from '../signals/detectors.js';
import type { Trajectory } from '../trajectory/schema.js';
import { correlateA11y, type A11yCorrelation } from './a11y.js';
import { clusterSessions, type Cluster, type Occurrence } from './cluster.js';
import type { ElementFingerprint } from './fingerprint.js';

export type Severity = 'HIGH' | 'MEDIUM' | 'LOW';

/** Score at or above which a finding is HIGH. */
export const HIGH_SCORE = 3;
/** Score at or above which a finding is MEDIUM. */
export const MEDIUM_SCORE = 1;

const MAX_QUOTES = 3;
const MAX_QUOTE_LENGTH = 220;

/** A pointer into a recorded session that shows the problem. */
export interface EvidenceRef {
  sessionId: string;
  persona: string;
  /** Step index inside the session. */
  step: number;
  signal: SignalKind;
  detail: string;
  /** Screenshot of that step, relative to the sessions directory. */
  screenshot: string;
}

/** What a synthetic user said while struggling. */
export interface PersonaQuote {
  persona: string;
  sessionId: string;
  step: number;
  text: string;
}

export interface ScoreBreakdown {
  /** Sessions that showed the problem divided by all sessions. */
  frequency: number;
  /** Weight of the strongest signal involved. */
  signalWeight: number;
  /** 1 plus the share of affected sessions that failed their task. */
  taskImpact: number;
  score: number;
}

export interface Finding {
  /** Stable id: the id of the cluster fingerprint. */
  id: string;
  title: string;
  severity: Severity;
  score: number;
  breakdown: ScoreBreakdown;
  fingerprint: ElementFingerprint;
  signalKinds: SignalKind[];
  /** Sessions that showed the problem, and how many ran in total. */
  sessionsAffected: number;
  sessionsTotal: number;
  /** Affected sessions that did not complete the task. */
  sessionsFailed: number;
  personas: string[];
  evidence: EvidenceRef[];
  quotes: PersonaQuote[];
  /** axe-core violations on the same element or page, worst first. */
  a11y: A11yCorrelation[];
}

export function severityOf(score: number): Severity {
  if (score >= HIGH_SCORE) return 'HIGH';
  if (score >= MEDIUM_SCORE) return 'MEDIUM';
  return 'LOW';
}

function round(value: number, places = 3): number {
  const f = 10 ** places;
  return Math.round(value * f) / f;
}

/**
 * Severity = frequency across sessions × strongest signal weight × task impact.
 * Task impact runs from 1 (every affected session still completed) to 2 (all of them failed).
 */
export function scoreCluster(cluster: Cluster, sessions: readonly Trajectory[]): ScoreBreakdown {
  const affected = new Set(cluster.sessionIds);
  const failed = sessions.filter((s) => affected.has(s.id) && s.status !== 'done').length;
  const frequency = sessions.length === 0 ? 0 : affected.size / sessions.length;
  const signalWeight = Math.max(0, ...cluster.occurrences.map((o) => o.signal.weight));
  const taskImpact = 1 + (affected.size === 0 ? 0 : failed / affected.size);
  return {
    frequency: round(frequency),
    signalWeight,
    taskImpact: round(taskImpact),
    score: round(frequency * signalWeight * taskImpact),
  };
}

function clip(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length <= MAX_QUOTE_LENGTH ? flat : `${flat.slice(0, MAX_QUOTE_LENGTH - 1).trimEnd()}…`;
}

function lastStep(signal: FrictionSignal): number {
  return signal.steps[signal.steps.length - 1] ?? 0;
}

/** Every step a signal points at, as evidence, with its screenshot. */
function evidenceFor(occurrence: Occurrence, session: Trajectory | undefined): EvidenceRef[] {
  const out: EvidenceRef[] = [];
  for (const index of occurrence.signal.steps) {
    const step = session?.steps.find((s) => s.index === index);
    if (!step) continue;
    out.push({
      sessionId: occurrence.sessionId,
      persona: occurrence.persona,
      step: index,
      signal: occurrence.signal.kind,
      detail: occurrence.signal.detail,
      screenshot: step.screenshot,
    });
  }
  return out;
}

/**
 * Pick up to three think-aloud quotes. The strongest signals come first, and each persona is
 * heard once before any persona is heard twice.
 */
function quotesFor(occurrences: readonly Occurrence[], byId: ReadonlyMap<string, Trajectory>): PersonaQuote[] {
  const ranked = [...occurrences].sort(
    (a, b) => b.signal.weight - a.signal.weight || a.sessionId.localeCompare(b.sessionId) || lastStep(a.signal) - lastStep(b.signal),
  );
  const candidates: PersonaQuote[] = [];
  const seen = new Set<string>();
  for (const occ of ranked) {
    const session = byId.get(occ.sessionId);
    const step = session?.steps.find((s) => s.index === lastStep(occ.signal));
    const text = step ? clip(step.action.think_aloud) : '';
    const key = `${occ.persona}\u0000${text.toLowerCase()}`;
    if (!step || !text || seen.has(key)) continue;
    seen.add(key);
    candidates.push({ persona: occ.persona, sessionId: occ.sessionId, step: step.index, text });
  }
  const firstPass: PersonaQuote[] = [];
  const rest: PersonaQuote[] = [];
  const personasHeard = new Set<string>();
  for (const q of candidates) {
    if (personasHeard.has(q.persona)) rest.push(q);
    else {
      personasHeard.add(q.persona);
      firstPass.push(q);
    }
  }
  return [...firstPass, ...rest].slice(0, MAX_QUOTES);
}

const SIGNAL_PHRASES: Readonly<Record<SignalKind, string>> = {
  dead_click: 'clicks did nothing',
  rage_click: 'repeated clicking',
  backtrack: 'users went back',
  loop: 'users went in circles',
  scroll_thrash: 'users scrolled up and down looking for the way forward',
  error_repeat: 'the same error appeared again',
  dwell: 'users hesitated',
  retype: 'users typed into the same field again and again',
  unlabeled: 'the control has no accessible name',
  no_focus_indicator: 'the keyboard focus is not visible',
  low_contrast: 'the text has too little contrast',
  vague_link: 'the link text does not say where it leads',
  ambiguous_link: 'the link text is shared with links that go elsewhere',
  ambiguous_button: 'the button name is shared with other buttons',
  vague_button: 'the button name does not say what it does',
  vague_field: 'the field name does not say what to enter',
  vague_title: 'the page title does not say what the page is',
  shared_title: 'the page title is the same as the title of other pages',
  ambiguous_field: 'the field name is shared with other fields',
  ambiguous_choice: 'the checkbox, radio button or switch name is shared with other choices',
  vague_choice: 'the checkbox, radio button or switch name does not say what it selects',
  filename_name: 'the link or button is named after an image file, not what it does',
  url_name: 'the link is named with a web address, which a screen reader reads out character by character',
  symbol_name: 'the link or button is named with symbols only, which screen readers skip or read inconsistently',
  long_name: 'the link or button name is a whole paragraph, which a screen reader reads out in full each time',
  truncated_name: 'the link name is cut off with an ellipsis, so what a screen reader reads out is incomplete',
  spelled_name: 'the link or button name is spelled out one letter at a time, so a screen reader announces each letter on its own',
  repeated_name: 'the link or button name says the same words twice or more, so a screen reader reads it out again and again',
  shouting_name: 'the link or button name is a whole sentence in capitals, which is hard to read and sounds like shouting',
  locked_field: 'the field is locked but people try to edit it',
  toggle_flip: 'people flip the switch back and forth and cannot tell what it does',
  stuck_toggle: 'the control looks like a toggle but does not change when clicked',
  no_role: 'the clickable element has no role',
  empty_link: 'the link goes nowhere',
  unannounced_file: 'the link opens a file without saying so',
  new_window: 'the link opens in a new window without saying so',
  disabled_click: 'the control is disabled and gives no way forward',
  silent_validation: 'the form refuses silently, without saying which required field is missing',
  unexplained_invalid: 'the field stays invalid after people correct it, and the page never says what is wrong',
  unmarked_required: 'the field is required, but nothing says so until the form is submitted',
  lost_input: 'what people type into the field is lost, so they have to enter it again',
  altered_input: 'the field changes what people type, so it keeps something other than what they entered',
  reverted_choice: 'the dropdown undoes what people choose, so they have to choose again',
  small_target: 'the tap target is too small for touch',
  give_up: 'users gave up',
};

function describeFingerprint(fp: ElementFingerprint): string {
  if (fp.role === 'page') return `page ${fp.urlPattern}`;
  return fp.name ? `${fp.role} "${fp.name}" on ${fp.urlPattern}` : `${fp.role} on ${fp.urlPattern}`;
}

function titleFor(fingerprint: ElementFingerprint, occurrences: readonly Occurrence[]): string {
  const strongest = [...occurrences].sort((a, b) => b.signal.weight - a.signal.weight || a.signal.kind.localeCompare(b.signal.kind))[0];
  const phrase = strongest ? SIGNAL_PHRASES[strongest.signal.kind] : 'friction';
  return `${describeFingerprint(fingerprint)}: ${phrase}`;
}

/** Build a scored, evidence-linked finding from one cluster. */
export function buildFinding(cluster: Cluster, sessions: readonly Trajectory[]): Finding {
  const byId = new Map(sessions.map((s) => [s.id, s]));
  const breakdown = scoreCluster(cluster, sessions);
  const evidence = cluster.occurrences
    .flatMap((occ) => evidenceFor(occ, byId.get(occ.sessionId)))
    .sort(
      (a, b) =>
        a.sessionId.localeCompare(b.sessionId) || a.step - b.step || a.signal.localeCompare(b.signal),
    );
  const failedIds = new Set(sessions.filter((s) => s.status !== 'done').map((s) => s.id));
  return {
    id: cluster.id,
    title: titleFor(cluster.fingerprint, cluster.occurrences),
    severity: severityOf(breakdown.score),
    score: breakdown.score,
    breakdown,
    fingerprint: cluster.fingerprint,
    signalKinds: [...new Set(cluster.occurrences.map((o) => o.signal.kind))].sort(
      (a, b) => SIGNAL_WEIGHTS[b] - SIGNAL_WEIGHTS[a] || a.localeCompare(b),
    ),
    sessionsAffected: cluster.sessionIds.length,
    sessionsTotal: sessions.length,
    sessionsFailed: cluster.sessionIds.filter((id) => failedIds.has(id)).length,
    personas: cluster.personas,
    evidence,
    quotes: quotesFor(cluster.occurrences, byId),
    a11y: correlateA11y(cluster, sessions),
  };
}

/** Ranked findings for a set of sessions: highest score first, ties broken by id. */
export function buildFindings(sessions: readonly Trajectory[], options: Partial<DetectorOptions> = {}): Finding[] {
  return clusterSessions(sessions, options)
    .map((cluster) => buildFinding(cluster, sessions))
    .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
}
