import { describe, expect, it } from 'vitest';
import type { DiffableFinding } from '@usertwin/core';
import { findingsToMarkdown } from '../src/summary.js';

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
