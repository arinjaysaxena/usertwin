import { describe, expect, it } from 'vitest';
import {
  buildFinding,
  buildFindings,
  clusterSessions,
  scoreCluster,
  severityOf,
  type Action,
  type SessionStatus,
  type Trajectory,
  type TrajectoryStep,
} from '../src/index.js';

const NONE = {
  kind: 'none' as const,
  evidence: { urlBefore: '', urlAfter: '', navigations: 0, mutations: 0, inputEvents: 0, requests: 0, hashDistance: 0, scrollBefore: 0, scrollAfter: 0, newMessages: [] },
  messages: [],
};

function deadClick(index: number, think: string, url = 'http://x/invite'): TrajectoryStep {
  const action: Action = { action: 'click', mark: 0, think_aloud: think };
  return {
    index,
    url,
    title: 't',
    screenshot: `shots/${String(index)}.png`,
    viewport: { width: 1, height: 1 },
    scrollY: 0,
    marks: [{ mark: 0, tag: 'button', role: 'button', name: 'Invite', state: {}, box: { x: 0, y: 0, w: 1, h: 1 }, selector: 'main > button#invite' }],
    action,
    outcome: { ok: true, detail: 'ok' },
    effect: NONE,
    stateHash: `h${String(index)}`,
    startedAt: new Date(Date.UTC(2026, 11, 8, 10, 0, index * 10)).toISOString(),
    durationMs: 10,
  };
}

function session(id: string, persona: string, status: SessionStatus, steps: TrajectoryStep[]): Trajectory {
  return { version: 1, id, task: 't', startUrl: 'http://x/invite', persona, startedAt: '2026-12-08T10:00:00.000Z', status, steps };
}

const calm = (id: string, persona = 'novice'): Trajectory => session(id, persona, 'done', []);

describe('severityOf', () => {
  it.each([
    [0, 'LOW'],
    [0.99, 'LOW'],
    [1, 'MEDIUM'],
    [2.99, 'MEDIUM'],
    [3, 'HIGH'],
    [10, 'HIGH'],
  ] as const)('score %s is %s', (score, expected) => {
    expect(severityOf(score)).toBe(expected);
  });
});

describe('scoreCluster', () => {
  it('multiplies frequency, strongest signal weight and task impact', () => {
    const sessions = [
      session('a', 'mobile', 'gave_up', [deadClick(0, 'nothing happens')]),
      session('b', 'mobile', 'done', [deadClick(0, 'hm')]),
      calm('c'),
      calm('d'),
    ];
    const cluster = clusterSessions(sessions)[0];
    if (!cluster) throw new Error('expected a cluster');
    const b = scoreCluster(cluster, sessions);
    expect(b.frequency).toBe(0.5);
    // dead clicks (2) plus the give-up on the same session do not share a fingerprint, so weight is 2.
    expect(b.signalWeight).toBe(2);
    expect(b.taskImpact).toBe(1.5);
    expect(b.score).toBe(1.5);
  });

  it('is zero with no sessions', () => {
    const empty = { id: 'x', fingerprint: { role: 'page', name: '', selector: '', urlPattern: '/' }, occurrences: [], sessionIds: [], personas: [] };
    expect(scoreCluster(empty, []).score).toBe(0);
  });
});

describe('buildFindings', () => {
  const sessions = [
    session('m1', 'mobile', 'gave_up', [deadClick(0, 'I tapped Invite and nothing happened'), deadClick(1, 'Still nothing, I am confused')]),
    session('m2', 'mobile', 'gave_up', [deadClick(0, 'Tapping again')]),
    session('n1', 'novice', 'done', [deadClick(0, 'This seems broken')]),
    calm('n2'),
  ];

  const buttonFinding = (all: readonly Trajectory[]) => buildFindings(all).find((f) => f.fingerprint.role === 'button');

  it('links evidence to sessions, steps and screenshots in a stable order', () => {
    const finding = buttonFinding(sessions);
    expect(finding?.sessionsAffected).toBe(3);
    expect(finding?.sessionsTotal).toBe(4);
    expect(finding?.sessionsFailed).toBe(2);
    expect(finding?.evidence.map((e) => `${e.sessionId}:${String(e.step)}:${e.signal}`)).toEqual([
      'm1:0:dead_click',
      'm1:1:dead_click',
      'm2:0:dead_click',
      'n1:0:dead_click',
    ]);
    expect(finding?.evidence[1]).toMatchObject({ persona: 'mobile', screenshot: 'shots/1.png' });
    expect(finding?.title).toBe('button "invite" on /invite: clicks did nothing');
  });

  it('quotes each persona before repeating one, at most three quotes', () => {
    const finding = buttonFinding(sessions);
    expect(finding?.quotes).toHaveLength(3);
    expect(finding?.quotes.map((q) => q.persona)).toEqual(['mobile', 'novice', 'mobile']);
    expect(finding?.quotes.every((q) => q.text.length > 0)).toBe(true);
  });

  it('ranks by score and is independent of session order', () => {
    const extra = session('x1', 'novice', 'done', [deadClick(0, 'meh', 'http://x/pricing')]);
    const all = [...sessions, extra];
    const forward = buildFindings(all);
    expect(forward.map((f) => f.score)).toEqual([...forward.map((f) => f.score)].sort((a, b) => b - a));
    expect(buildFindings([...all].reverse()).map((f) => f.id)).toEqual(forward.map((f) => f.id));
    expect(forward[0]).toMatchObject({ severity: 'HIGH', fingerprint: { role: 'page' }, signalKinds: ['give_up'] });
    expect(forward.at(-1)).toMatchObject({ severity: 'LOW', sessionsAffected: 1 });
  });

  it('collapses whitespace and clips very long think-aloud text', () => {
    const long = `${'word '.repeat(100)}end`;
    const s = [session('l1', 'novice', 'gave_up', [deadClick(0, `  ${long}\n`)])];
    const cluster = clusterSessions(s)[0];
    if (!cluster) throw new Error('expected a cluster');
    const quote = buildFinding(cluster, s).quotes[0];
    expect(quote?.text.length).toBeLessThanOrEqual(220);
    expect(quote?.text.endsWith('…')).toBe(true);
    expect(quote?.text).not.toMatch(/\s{2}/);
  });

  it('returns nothing when no session shows friction', () => {
    expect(buildFindings([calm('a'), calm('b')])).toEqual([]);
  });
});
