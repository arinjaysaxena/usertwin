import { describe, expect, it } from 'vitest';
import {
  clusterSessions,
  fingerprintId,
  fingerprintPage,
  fingerprintsMatch,
  fingerprintTarget,
  normalizeName,
  stableSelector,
  urlPattern,
  type Action,
  type Trajectory,
  type TrajectoryStep,
} from '../src/index.js';

describe('urlPattern', () => {
  it.each([
    ['https://x.test/orders/17?tab=2#top', '/orders/:id'],
    ['https://x.test/Orders/17/', '/orders/:id'],
    ['https://x.test/u/123e4567-e89b-12d3-a456-426614174000/edit', '/u/:id/edit'],
    ['https://x.test/files/9f86d081884c7d659a2f', '/files/:id'],
    ['https://x.test/', '/'],
    ['/relative/42?x=1', '/relative/:id'],
    ['https://x.test/a%20b', '/a b'],
    ['https://x.test/100%/x', '/100%/x'],
  ])('%s -> %s', (url, expected) => {
    expect(urlPattern(url)).toBe(expected);
  });
});

describe('normalizeName', () => {
  it('ignores case, spacing and counters', () => {
    expect(normalizeName('  Cart   (3) ')).toBe(normalizeName('cart (12)'));
  });
});

describe('stableSelector', () => {
  it('keeps from the last anchor and wildcards generated ids', () => {
    expect(stableSelector('main > form > button:nth-of-type(2)')).toBe('main > form > button:nth-of-type(2)');
    expect(stableSelector('div > form#signup > button')).toBe('form#signup > button');
    expect(stableSelector('div > section[data-testid="pay"] > button')).toBe('section[data-testid="pay"] > button');
    expect(stableSelector('button#btn-48213')).toBe('button#*');
    expect(stableSelector(String.raw`input#\:r1\:`)).toBe('input#*');
    expect(stableSelector('button#continue')).toBe('button#continue');
  });
});

describe('fingerprint matching', () => {
  const target = { role: 'button', name: 'Continue', selector: 'button#go' };
  const a = fingerprintTarget(target, 'http://x/orders/1');

  it('matches the same element across ids in the page URL', () => {
    expect(fingerprintsMatch(a, fingerprintTarget(target, 'http://other/orders/2?x=1'))).toBe(true);
  });

  it('matches by label when the selector changed, but not by role alone', () => {
    expect(fingerprintsMatch(a, fingerprintTarget({ ...target, selector: 'div > button' }, 'http://x/orders/9'))).toBe(true);
    expect(fingerprintsMatch(a, fingerprintTarget({ role: 'button', name: 'Cancel', selector: 'div > button' }, 'http://x/orders/9'))).toBe(false);
    const unnamed = fingerprintTarget({ role: 'button', name: '', selector: 'a' }, 'http://x/orders/1');
    expect(fingerprintsMatch(unnamed, fingerprintTarget({ role: 'button', name: '', selector: 'b' }, 'http://x/orders/1'))).toBe(false);
  });

  it('never matches across different pages or between page and element', () => {
    expect(fingerprintsMatch(a, fingerprintTarget(target, 'http://x/cart'))).toBe(false);
    expect(fingerprintsMatch(a, fingerprintPage('http://x/orders/1'))).toBe(false);
    expect(fingerprintsMatch(fingerprintPage('http://x/orders/1'), fingerprintPage('http://x/orders/2'))).toBe(true);
  });

  it('gives stable ids that differ between elements', () => {
    expect(fingerprintId(a)).toBe(fingerprintId(fingerprintTarget(target, 'http://z/orders/5')));
    expect(fingerprintId(a)).toMatch(/^[0-9a-f]{8}$/);
    expect(fingerprintId(a)).not.toBe(fingerprintId(fingerprintTarget({ ...target, selector: 'button#stop', name: 'Stop' }, 'http://x/orders/1')));
  });
});

const NONE = {
  kind: 'none' as const,
  evidence: { urlBefore: '', urlAfter: '', navigations: 0, mutations: 0, inputEvents: 0, requests: 0, hashDistance: 0, scrollBefore: 0, scrollAfter: 0, newMessages: [] },
  messages: [],
};

function deadClickSession(id: string, persona: string, url: string, name: string, selector: string): Trajectory {
  const action: Action = { action: 'click', mark: 0, think_aloud: 'trying' };
  const step: TrajectoryStep = {
    index: 0,
    url,
    title: 't',
    screenshot: 's.png',
    viewport: { width: 1, height: 1 },
    scrollY: 0,
    marks: [{ mark: 0, tag: 'button', role: 'button', name, state: {}, box: { x: 0, y: 0, w: 1, h: 1 }, selector }],
    action,
    outcome: { ok: true, detail: 'ok' },
    effect: NONE,
    stateHash: 'h',
    startedAt: '2026-12-01T10:00:00.000Z',
    durationMs: 10,
  };
  return { version: 1, id, task: 't', startUrl: url, persona, startedAt: step.startedAt, status: 'done', steps: [step] };
}

describe('clusterSessions', () => {
  it('groups the same problem across sessions and personas, whatever the order', () => {
    const sessions = [
      deadClickSession('s1', 'novice', 'http://x/signup', 'Continue', 'form#signup > button'),
      deadClickSession('s2', 'mobile', 'http://x/signup?ref=ad', 'Continue', 'form#signup > button'),
      deadClickSession('s3', 'novice', 'http://x/signup', 'Continue', 'div > button'),
      deadClickSession('s4', 'novice', 'http://x/pricing', 'Buy', 'button#buy'),
    ];
    const forward = clusterSessions(sessions);
    const backward = clusterSessions([...sessions].reverse());
    expect(forward).toHaveLength(2);
    expect(forward[0]).toMatchObject({ sessionIds: ['s1', 's2', 's3'], personas: ['novice', 'mobile'] });
    expect(forward[0]?.occurrences.every((o) => o.signal.kind === 'dead_click')).toBe(true);
    expect(forward[1]?.sessionIds).toEqual(['s4']);
    expect(backward.map((c) => c.id)).toEqual(forward.map((c) => c.id));
  });

  it('bridges selector and label changes transitively', () => {
    const sessions = [
      deadClickSession('s1', 'novice', 'http://x/p', 'Save', 'button#save'),
      deadClickSession('s2', 'novice', 'http://x/p', 'Save', 'div > button'),
      deadClickSession('s3', 'novice', 'http://x/p', 'Store', 'div > button'),
    ];
    const clusters = clusterSessions(sessions);
    expect(clusters).toHaveLength(1);
    expect(clusters[0]?.sessionIds).toEqual(['s1', 's2', 's3']);
  });

  it('returns nothing for sessions without friction', () => {
    const calm = deadClickSession('s1', 'novice', 'http://x/a', 'Go', '#go');
    const step = calm.steps[0];
    if (!step) throw new Error('fixture');
    expect(clusterSessions([{ ...calm, steps: [{ ...step, effect: { ...NONE, kind: 'navigation' } }] }])).toEqual([]);
  });
});
