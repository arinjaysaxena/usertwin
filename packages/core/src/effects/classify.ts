/** What an action visibly did. `none` is what makes a click "dead". */
export type EffectKind = 'navigation' | 'validation' | 'dom-change' | 'input' | 'network' | 'scroll' | 'none';

export interface EffectEvidence {
  urlBefore: string;
  urlAfter: string;
  /** Main-frame navigations observed during the action (including same-document ones). */
  navigations: number;
  /** DOM mutations outside usertwin's own overlay. */
  mutations: number;
  /** `input`/`change` events fired by form controls. */
  inputEvents: number;
  /** fetch/XHR/document requests started. */
  requests: number;
  /** Hamming distance between the before/after screenshot hashes (0-64). */
  hashDistance: number;
  scrollBefore: number;
  scrollAfter: number;
  /** Validation messages visible after the action that were not visible before. */
  newMessages: string[];
}

export interface Effect {
  kind: EffectKind;
  evidence: EffectEvidence;
  /** Validation messages visible after the action (new or not): lets later steps spot repeats. */
  messages: string[];
}

/** Hash distance at or above which a purely visual change counts (small values are anti-aliasing and caret noise). */
export const VISUAL_CHANGE_BITS = 4;

/**
 * Decide what an action did from the collected evidence. Order matters: leaving the page outranks a
 * validation message, which outranks a plain DOM change; a scroll only counts when nothing else moved.
 */
export function classifyEffect(evidence: EffectEvidence): EffectKind {
  if (evidence.navigations > 0 || evidence.urlBefore !== evidence.urlAfter) return 'navigation';
  if (evidence.newMessages.length > 0) return 'validation';
  if (evidence.mutations > 0) return 'dom-change';
  if (evidence.inputEvents > 0) return 'input';
  if (evidence.requests > 0) return 'network';
  if (evidence.scrollBefore !== evidence.scrollAfter) return 'scroll';
  if (evidence.hashDistance >= VISUAL_CHANGE_BITS) return 'dom-change';
  return 'none';
}

/** True when the action produced nothing a user could see or that left the browser. */
export function isDeadEffect(effect: Pick<Effect, 'kind'>): boolean {
  return effect.kind === 'none';
}
