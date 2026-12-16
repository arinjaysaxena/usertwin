import { describe, expect, it } from 'vitest';
import type { DiffableFinding, FindingsDiff } from '@usertwin/core';
import { diffToMarkdown, findingsToMarkdown, replayToMarkdown, runToMarkdown } from '../src/summary.js';

const finding: DiffableFinding = {
  id: 'f-1',
  title: 'Button "Pay | now" does nothing',
  severity: 'HIGH',
  score: 9.5,
  fingerprint: { role: 'button', name: 'Pay <b>', selector: '#pay', urlPattern: '/checkout' },
  signalKinds: ['DEAD_CLICK', 'RAGE_CLICK'],
  sessionsAffected: 2,
  sessionsTotal: 3,
  sessionsFailed: 1,
  personas: ['novice', 'skimmer'],
};

describe('findingsToMarkdown', () => {
  it('writes a headline and one table row per finding, escaping table and HTML characters', () => {
    const md = findingsToMarkdown([finding], { sessions: 3, completed: 2 });
    expect(md).toContain('## usertwin findings');
    expect(md).toContain('2 of 3 sessions completed · 1 finding');
    expect(md).toContain('| HIGH | Button "Pay \\| now" does nothing | button "Pay &lt;b&gt;" on /checkout | 2 of 3 | novice, skimmer | DEAD_CLICK, RAGE_CLICK |');
    expect(md.endsWith('\n')).toBe(true);
  });

  it('says so when there are no findings', () => {
    const md = findingsToMarkdown([], { sessions: 2, completed: 2 });
    expect(md).toContain('2 of 2 sessions completed · 0 findings');
    expect(md).toContain('No findings.');
    expect(md).not.toContain('| Severity');
  });
});

describe('diffToMarkdown', () => {
  const empty: FindingsDiff = {
    added: [],
    resolved: [],
    worse: [],
    improved: [],
    unchanged: [],
    completion: { baseline: 1, current: 1, delta: 0 },
    newHigh: [],
    regression: false,
  };

  it('lists new, worse, resolved and improved findings with the verdict and completion change', () => {
    const medium: DiffableFinding = { ...finding, id: 'f-2', title: 'Link "Back" | loops', severity: 'MEDIUM', score: 4 };
    const md = diffToMarkdown({
      ...empty,
      added: [finding],
      worse: [{ before: { ...medium, severity: 'LOW' }, after: medium }],
      resolved: [{ ...finding, id: 'f-3', title: 'Old problem', severity: 'LOW', score: 1 }],
      improved: [{ before: finding, after: { ...finding, severity: 'MEDIUM' } }],
      unchanged: [{ before: finding, after: finding }],
      completion: { baseline: 1, current: 0.5, delta: -0.5 },
      newHigh: [finding],
      regression: true,
    });
    expect(md).toContain('## usertwin diff');
    expect(md).toContain('**Regression**');
    expect(md).toContain('Completion 100% → 50% (-50 pts)');
    expect(md).toContain('| New | HIGH | Button "Pay \\| now" does nothing |');
    expect(md).toContain('| Worse | LOW → MEDIUM | Link "Back" \\| loops |');
    expect(md).toContain('| Resolved | LOW | Old problem |');
    expect(md).toContain('| Improved | HIGH → MEDIUM | Button "Pay \\| now" does nothing |');
    expect(md).toContain('1 finding unchanged.');
    expect(md.endsWith('\n')).toBe(true);
  });

  it('says so when nothing changed', () => {
    const md = diffToMarkdown({ ...empty, unchanged: [{ before: finding, after: finding }] });
    expect(md).toContain('**No regression**');
    expect(md).toContain('Completion 100% → 100% (0 pts)');
    expect(md).toContain('No findings changed (1 unchanged).');
    expect(md).not.toContain('| Change');
  });
});

describe('replayToMarkdown', () => {
  const base = { source: '/s/a|b.json', baseUrl: undefined, steps: 4, matched: 4, divergedAt: undefined, reason: undefined };
  it('reports a reproduced session', () => {
    const md = replayToMarkdown({ ...base, reproduced: true });
    expect(md).toContain('## usertwin replay');
    expect(md).toContain('**Reproduced** 4 of 4 steps without a model.');
    expect(md).toContain('a\\|b.json');
  });
  it('reports the divergence step and an escaped reason', () => {
    const md = replayToMarkdown({ ...base, reproduced: false, matched: 1, divergedAt: 1, reason: 'no <b>x</b> | y', baseUrl: 'https://x.dev' });
    expect(md).toContain('**Diverged** at step 1 after 1 of 4 matching steps against `https://x.dev`.');
    expect(md).toContain('Reason: no &lt;b&gt;x&lt;/b&gt; \\| y');
  });
});

describe('runToMarkdown', () => {
  const session = (over: Record<string, unknown>) => ({
    id: 's-1',
    task: 'sign up',
    journey: undefined,
    persona: 'novice',
    status: 'done' as const,
    steps: 5,
    endReason: undefined,
    signals: {},
    ...over,
  });

  it('writes the headline and one row per session with its outcome, escaping table characters', () => {
    const md = runToMarkdown({
      url: 'https://shop.test',
      sessions: [session({}), session({ persona: 'skimmer', task: 'a | b', status: 'gave_up', steps: 9, endReason: 'stuck <here>', signals: { rage_click: 3 } })],
      skippedForBudget: 0,
      skippedTasks: 0,
    });
    expect(md).toContain('## usertwin run');
    expect(md).toContain('1 of 2 sessions completed on `https://shop.test`');
    expect(md).toContain('| novice | sign up | Completed | 5 |  |  |');
    expect(md).toContain('| skimmer | a \\| b | Gave up | 9 | rage_click x3 | stuck &lt;here&gt; |');
  });

  it('notes sessions and journey tasks that did not run', () => {
    const md = runToMarkdown({ url: 'https://shop.test', sessions: [session({})], skippedForBudget: 1, skippedTasks: 2 });
    expect(md).toContain('1 session skipped by `--max-tokens`.');
    expect(md).toContain('2 journey tasks not run');
  });
});
