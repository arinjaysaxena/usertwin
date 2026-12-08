import { describe, expect, it } from 'vitest';
import {
  buildFindings,
  clusterSessions,
  correlateA11y,
  normalizeViolations,
  selectorsMatch,
  type Action,
  type AxeViolation,
  type PageA11y,
  type Trajectory,
  type TrajectoryStep,
} from '../src/index.js';

const NONE = {
  kind: 'none' as const,
  evidence: { urlBefore: '', urlAfter: '', navigations: 0, mutations: 0, inputEvents: 0, requests: 0, hashDistance: 0, scrollBefore: 0, scrollAfter: 0, newMessages: [] },
  messages: [],
};

function deadClick(url: string): TrajectoryStep {
  const action: Action = { action: 'click', mark: 0, think_aloud: 'hmm' };
  return {
    index: 0,
    url,
    title: 't',
    screenshot: 's.png',
    viewport: { width: 1, height: 1 },
    scrollY: 0,
    marks: [{ mark: 0, tag: 'button', role: 'button', name: 'Subscribe', state: {}, box: { x: 0, y: 0, w: 1, h: 1 }, selector: 'form#join > button' }],
    action,
    outcome: { ok: true, detail: 'ok' },
    effect: NONE,
    stateHash: 'h',
    startedAt: '2026-12-08T10:00:00.000Z',
    durationMs: 1,
  };
}

const violation = (ruleId: string, impact: AxeViolation['impact'], selectors: string[]): AxeViolation => ({
  ruleId,
  impact,
  help: `${ruleId} help`,
  nodes: selectors.map((selector) => ({ selector, html: '<x>' })),
});

function session(id: string, a11y: PageA11y[] | undefined, url = 'http://x/news?utm=1'): Trajectory {
  return {
    version: 1,
    id,
    task: 't',
    startUrl: url,
    persona: 'low-vision',
    startedAt: '2026-12-08T10:00:00.000Z',
    status: 'done',
    steps: [deadClick(url)],
    ...(a11y ? { a11y } : {}),
  };
}

describe('selectorsMatch', () => {
  it('compares stable selectors and accepts a tail of a longer path', () => {
    expect(selectorsMatch('div > form#join > button', 'form#join > button')).toBe(true);
    expect(selectorsMatch('main > p#help', '#help')).toBe(false);
    expect(selectorsMatch('p#help', 'p#help')).toBe(true);
    expect(selectorsMatch('form#join > button', 'form#other > button')).toBe(false);
    expect(selectorsMatch('', 'a')).toBe(false);
  });
});

describe('normalizeViolations', () => {
  it('flattens targets, clips html, defaults unknown impact and sorts by rule', () => {
    const out = normalizeViolations([
      { id: 'region', impact: null, help: 'h', nodes: [{ target: ['html'], html: 'x'.repeat(400) }] },
      { id: 'color-contrast', impact: 'serious', help: 'c', helpUrl: 'https://u', nodes: [{ target: [['iframe', '#a']], html: '<p>', failureSummary: 'Fix\n  this' }] },
    ]);
    expect(out.map((v) => v.ruleId)).toEqual(['color-contrast', 'region']);
    expect(out[0]?.nodes[0]).toMatchObject({ selector: 'iframe >> #a', summary: 'Fix this' });
    expect(out[1]?.impact).toBe('minor');
    expect(out[1]?.nodes[0]?.html).toHaveLength(300);
  });
});

describe('correlateA11y', () => {
  const page = (violations: AxeViolation[], url = 'http://x/news'): PageA11y => ({ url, violations });

  it('links violations on the very element, ordered by impact', () => {
    const s = [
      session('a', [page([violation('label', 'minor', ['form#join > button']), violation('color-contrast', 'serious', ['div > form#join > button', 'p#help'])])]),
      session('b', [page([violation('color-contrast', 'serious', ['form#join > button'])])]),
    ];
    const cluster = clusterSessions(s).find((c) => c.fingerprint.role === 'button');
    if (!cluster) throw new Error('expected a button cluster');
    const out = correlateA11y(cluster, s);
    expect(out.map((c) => `${c.ruleId}:${c.match}`)).toEqual(['color-contrast:element', 'label:element']);
    expect(out[0]?.sessionIds).toEqual(['a', 'b']);
    expect(out[0]?.selectors).toEqual(['div > form#join > button', 'form#join > button']);
  });

  it('ignores other elements, other pages and sessions outside the cluster', () => {
    const s = [
      session('a', [page([violation('color-contrast', 'serious', ['p#help'])]), page([violation('label', 'minor', ['form#join > button'])], 'http://x/other')]),
      session('b', undefined),
    ];
    const cluster = clusterSessions(s).find((c) => c.fingerprint.role === 'button');
    if (!cluster) throw new Error('expected a button cluster');
    expect(correlateA11y(cluster, s)).toEqual([]);
  });

  it('attaches page-wide violations to page-level findings only', () => {
    const failed = (id: string): Trajectory => ({ ...session(id, [page([violation('color-contrast', 'serious', ['p#help'])])]), status: 'gave_up' });
    const findings = buildFindings([failed('a'), failed('b')]);
    const pageFinding = findings.find((f) => f.fingerprint.role === 'page');
    const buttonFinding = findings.find((f) => f.fingerprint.role === 'button');
    expect(pageFinding?.a11y).toMatchObject([{ ruleId: 'color-contrast', match: 'page', sessionIds: ['a', 'b'], selectors: ['p#help'] }]);
    expect(buttonFinding?.a11y).toEqual([]);
  });
});
