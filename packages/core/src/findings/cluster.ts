import { detectSignals, type DetectorOptions, type FrictionSignal } from '../signals/detectors.js';
import type { Trajectory } from '../trajectory/schema.js';
import { fingerprintId, fingerprintPage, fingerprintsMatch, fingerprintTarget, type ElementFingerprint } from './fingerprint.js';

/** One friction signal, tied to the session and persona that produced it. */
export interface Occurrence {
  sessionId: string;
  persona: string;
  signal: FrictionSignal;
  /** Fingerprint of the element (or page) this occurrence is about. */
  fingerprint: ElementFingerprint;
}

/** All occurrences, across sessions, that describe the same element or page problem. */
export interface Cluster {
  /** Stable id derived from the cluster's canonical fingerprint. */
  id: string;
  fingerprint: ElementFingerprint;
  occurrences: Occurrence[];
  /** Distinct session ids, in first-seen order. */
  sessionIds: string[];
  /** Distinct persona ids, in first-seen order. */
  personas: string[];
}

function urlAtStep(session: Trajectory, stepIndex: number | undefined): string {
  const step = session.steps.find((s) => s.index === stepIndex) ?? session.steps[0];
  return step?.url ?? session.startUrl;
}

/** Turn every session's signals into occurrences with a fingerprint each. */
export function collectOccurrences(sessions: readonly Trajectory[], options: Partial<DetectorOptions> = {}): Occurrence[] {
  const out: Occurrence[] = [];
  for (const session of sessions) {
    for (const signal of detectSignals(session, options)) {
      // Signals that span steps (rage clicks, error repeats) are placed where they were last seen.
      const url = urlAtStep(session, signal.steps[signal.steps.length - 1]);
      const fingerprint = signal.target ? fingerprintTarget(signal.target, url) : fingerprintPage(url);
      out.push({ sessionId: session.id, persona: session.persona, signal, fingerprint });
    }
  }
  return out;
}

/**
 * Group occurrences by fingerprint. Matching is transitive (union-find), so a selector change on one
 * deploy and a label change on another still end up in one cluster. Output order is deterministic:
 * clusters sort by size, then id.
 */
export function clusterOccurrences(occurrences: readonly Occurrence[]): Cluster[] {
  const parent = occurrences.map((_, i) => i);
  const find = (i: number): number => {
    let root = i;
    while (parent[root] !== root) root = parent[root] ?? root;
    while (parent[i] !== root) {
      const next = parent[i] ?? root;
      parent[i] = root;
      i = next;
    }
    return root;
  };
  for (let i = 0; i < occurrences.length; i++) {
    for (let j = i + 1; j < occurrences.length; j++) {
      const a = occurrences[i];
      const b = occurrences[j];
      if (a && b && fingerprintsMatch(a.fingerprint, b.fingerprint)) parent[find(j)] = find(i);
    }
  }

  const groups = new Map<number, Occurrence[]>();
  occurrences.forEach((occ, i) => {
    const root = find(i);
    groups.set(root, [...(groups.get(root) ?? []), occ]);
  });

  const clusters: Cluster[] = [...groups.values()].map((members) => {
    const fingerprint = canonicalFingerprint(members.map((m) => m.fingerprint));
    return {
      id: fingerprintId(fingerprint),
      fingerprint,
      occurrences: members,
      sessionIds: [...new Set(members.map((m) => m.sessionId))],
      personas: [...new Set(members.map((m) => m.persona))],
    };
  });
  return clusters.sort((a, b) => b.occurrences.length - a.occurrences.length || a.id.localeCompare(b.id));
}

/** The member fingerprint that is smallest by id, so the cluster id does not depend on session order. */
function canonicalFingerprint(fingerprints: ElementFingerprint[]): ElementFingerprint {
  const first = fingerprints[0];
  if (!first) throw new Error('A cluster needs at least one fingerprint');
  return fingerprints.reduce((best, fp) => (fingerprintId(fp) < fingerprintId(best) ? fp : best), first);
}

/** Detect signals in every session and cluster them across sessions and personas. */
export function clusterSessions(sessions: readonly Trajectory[], options: Partial<DetectorOptions> = {}): Cluster[] {
  return clusterOccurrences(collectOccurrences(sessions, options));
}
