import type { AxeImpact, AxeViolation } from '../a11y/schema.js';
import type { Trajectory } from '../trajectory/schema.js';
import type { Cluster } from './cluster.js';
import { stableSelector, urlPattern, type ElementFingerprint } from './fingerprint.js';

/**
 * How an axe violation relates to a finding:
 * - `element`: axe flagged the very element the friction was observed on;
 * - `page`: the finding is about a whole page, and axe flagged something on that page.
 */
export type A11yMatch = 'element' | 'page';

export interface A11yCorrelation {
  ruleId: string;
  impact: AxeImpact;
  help: string;
  match: A11yMatch;
  /** Sessions in the finding that visited the page where axe reported the rule. */
  sessionIds: string[];
  /** Selectors of the flagged elements on the matching pages (all of them for `page` matches, capped). */
  selectors: string[];
}

const IMPACT_ORDER: readonly AxeImpact[] = ['critical', 'serious', 'moderate', 'minor'];
const MAX_SELECTORS = 5;

/** True when two selectors, once stripped of volatile parts, name the same element. */
export function selectorsMatch(a: string, b: string): boolean {
  const x = stableSelector(a.trim());
  const y = stableSelector(b.trim());
  if (!x || !y) return false;
  if (x === y) return true;
  // One selector may be the tail of a longer path to the same element.
  return x.endsWith(` > ${y}`) || y.endsWith(` > ${x}`);
}

function nodesFor(violation: AxeViolation, fingerprint: ElementFingerprint): { match: A11yMatch; selectors: string[] } | undefined {
  if (fingerprint.role === 'page') {
    return violation.nodes.length > 0 ? { match: 'page', selectors: violation.nodes.map((n) => n.selector) } : undefined;
  }
  const hits = violation.nodes.filter((n) => selectorsMatch(n.selector, fingerprint.selector));
  return hits.length > 0 ? { match: 'element', selectors: hits.map((n) => n.selector) } : undefined;
}

/**
 * Link a cluster to the axe-core violations on the pages where it happened. Only pages whose URL
 * pattern equals the fingerprint's are considered, so a contrast problem on another page never
 * decorates an unrelated finding. Results are ordered by impact, then rule id.
 */
export function correlateA11y(cluster: Cluster, sessions: readonly Trajectory[]): A11yCorrelation[] {
  const affected = new Set(cluster.sessionIds);
  const byRule = new Map<string, A11yCorrelation>();
  for (const session of sessions) {
    if (!affected.has(session.id)) continue;
    for (const page of session.a11y ?? []) {
      if (urlPattern(page.url) !== cluster.fingerprint.urlPattern) continue;
      for (const violation of page.violations) {
        const found = nodesFor(violation, cluster.fingerprint);
        if (!found) continue;
        const key = `${violation.ruleId}\u0000${found.match}`;
        const entry = byRule.get(key) ?? {
          ruleId: violation.ruleId,
          impact: violation.impact,
          help: violation.help,
          match: found.match,
          sessionIds: [],
          selectors: [],
        };
        if (!entry.sessionIds.includes(session.id)) entry.sessionIds.push(session.id);
        for (const selector of found.selectors) {
          if (entry.selectors.length < MAX_SELECTORS && !entry.selectors.includes(selector)) entry.selectors.push(selector);
        }
        byRule.set(key, entry);
      }
    }
  }
  return [...byRule.values()].sort(
    (a, b) =>
      IMPACT_ORDER.indexOf(a.impact) - IMPACT_ORDER.indexOf(b.impact) ||
      a.ruleId.localeCompare(b.ruleId) ||
      a.match.localeCompare(b.match),
  );
}
