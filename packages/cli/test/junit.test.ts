import { describe, expect, it } from 'vitest';
import type { DiffableFinding } from '@usertwin/core';
import { failsGate, findingsToJunit } from '../src/junit.js';

function finding(over: Partial<DiffableFinding>): DiffableFinding {
  return {
    id: 'f-1',
    title: 'Button "Pay" does nothing',
    severity: 'HIGH',
    score: 9.5,
    fingerprint: { role: 'button', name: 'Pay <now>', selector: '#pay', urlPattern: '/checkout' },
    signalKinds: ['DEAD_CLICK', 'RAGE_CLICK'],
    sessionsAffected: 2,
    sessionsTotal: 3,
    sessionsFailed: 1,
    personas: ['novice', 'skimmer'],
    ...over,
  };
}

describe('findingsToJunit', () => {
  it('writes one failing test case per finding when there is no threshold', () => {
    const xml = findingsToJunit([finding({}), finding({ id: 'f-2', severity: 'LOW', title: 'Tiny label' })], null);
    expect(xml).toContain('<testsuite name="usertwin" tests="2" failures="2" errors="0" skipped="0">');
    expect(xml).toContain('<testcase classname="usertwin.HIGH" name="[HIGH] Button &quot;Pay&quot; does nothing">');
    expect(xml).toContain('<failure type="LOW" message="Tiny label">');
    expect(xml.endsWith('</testsuite>\n')).toBe(true);
  });

  it('only fails findings at or above the threshold; the rest pass', () => {
    const xml = findingsToJunit([finding({}), finding({ id: 'f-2', severity: 'MEDIUM' }), finding({ id: 'f-3', severity: 'LOW' })], 'MEDIUM');
    expect(xml).toContain('tests="3" failures="2"');
    expect(xml.match(/<failure /g)).toHaveLength(2);
    expect(xml).toContain('<testcase classname="usertwin.LOW" name="[LOW] Button &quot;Pay&quot; does nothing">\n  </testcase>');
  });

  it('escapes markup and drops characters XML cannot carry', () => {
    const xml = findingsToJunit([finding({ title: 'a < b & c\u0001\nd' })], null);
    expect(xml).toContain('a &lt; b &amp; c&#10;d');
    expect(xml).toContain('Pay &lt;now&gt;');
    expect(xml).not.toContain('\u0001');
  });

  it('reports an empty suite when nothing was found', () => {
    expect(findingsToJunit([], 'HIGH')).toContain('tests="0" failures="0"');
  });

  it('orders severities for the gate', () => {
    expect(failsGate('LOW', 'MEDIUM')).toBe(false);
    expect(failsGate('HIGH', 'MEDIUM')).toBe(true);
    expect(failsGate('LOW', null)).toBe(true);
  });
});
