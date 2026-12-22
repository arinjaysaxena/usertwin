import { describe, expect, it } from 'vitest';
import type { DiffableFinding, FindingsDiff } from '@usertwin/core';
import { diffToAnnotations, diffToJunit, diffToSarif, failsGate, findingsToAnnotations, findingsToJunit, findingsToSarif, replayToAnnotations, replayToJunit, runToJunit, compareToJunit } from '../src/junit.js';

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

describe('findingsToAnnotations', () => {
  it('maps severity to error, warning and notice and describes the element', () => {
    const lines = findingsToAnnotations([finding({}), finding({ id: 'f-2', severity: 'MEDIUM' }), finding({ id: 'f-3', severity: 'LOW' })]);
    expect(lines.map((l) => l.split(' ')[0])).toEqual(['::error', '::warning', '::notice']);
    expect(lines[0]).toBe(
      '::error title=UX HIGH%3A Button "Pay" does nothing::button "Pay <now>" on /checkout: 2 of 3 sessions affected (novice, skimmer); signals DEAD_CLICK, RAGE_CLICK; id f-1',
    );
  });

  it('escapes workflow command characters so a title cannot start a new command', () => {
    const [line] = findingsToAnnotations([finding({ title: '100% broken,\n::error::x', fingerprint: { role: 'button', name: 'a\nb', selector: '#x', urlPattern: '/' } })]);
    expect(line).not.toContain('\n');
    expect(line).toContain('title=UX HIGH%3A 100%25 broken%2C%0A%3A%3Aerror%3A%3Ax::');
    expect(line).toContain('button "a%0Ab" on /');
  });
});

describe('diffToAnnotations', () => {
  const none: FindingsDiff = {
    added: [],
    resolved: [],
    worse: [],
    improved: [],
    unchanged: [],
    completion: { baseline: 1, current: 1, delta: 0 },
    newHigh: [],
    regression: false,
  };

  it('annotates new and worse findings by severity and the completion drop, not resolved ones', () => {
    const lines = diffToAnnotations({
      ...none,
      added: [finding({ id: 'n', severity: 'MEDIUM', title: 'New, odd: 50%' })],
      worse: [{ before: finding({ id: 'w', severity: 'LOW' }), after: finding({ id: 'w', severity: 'HIGH' }) }],
      resolved: [finding({ id: 'r' })],
      completion: { baseline: 1, current: 0.5, delta: -0.5 },
      regression: true,
    });
    expect(lines).toEqual([
      '::error title=UX regression%3A completion rate fell::Completion 100%25 -> 50%25',
      expect.stringMatching(/^::warning title=New UX MEDIUM%3A New%2C odd%3A 50%25::/),
      expect.stringMatching(/^::error title=Worse UX LOW -> HIGH%3A Button "Pay" does nothing::.*id w$/),
    ]);
  });

  it('is empty when nothing got worse', () => {
    expect(diffToAnnotations({ ...none, resolved: [finding({})] })).toEqual([]);
  });
});

describe('findingsToSarif', () => {
  it('writes a SARIF 2.1.0 log with one result per finding and levels from severity', () => {
    const log = JSON.parse(findingsToSarif([finding({}), finding({ id: 'f-2', severity: 'MEDIUM', signalKinds: ['LOOP'] }), finding({ id: 'f-3', severity: 'LOW', signalKinds: ['DWELL'] })])) as {
      version: string;
      runs: { tool: { driver: { name: string; rules: { id: string }[] } }; results: { ruleId: string; level: string; partialFingerprints: Record<string, string>; locations: { logicalLocations: { fullyQualifiedName: string }[] }[]; message: { text: string } }[] }[];
    };
    expect(log.version).toBe('2.1.0');
    const [run] = log.runs;
    if (run === undefined) throw new Error('no run');
    expect(run.tool.driver.name).toBe('usertwin');
    expect(run.tool.driver.rules.map((r) => r.id)).toEqual(['usertwin/DEAD_CLICK', 'usertwin/DWELL', 'usertwin/LOOP']);
    expect(run.results.map((r) => r.level)).toEqual(['error', 'warning', 'note']);
    expect(run.results.map((r) => r.ruleId)).toEqual(['usertwin/DEAD_CLICK', 'usertwin/LOOP', 'usertwin/DWELL']);
    expect(run.results[0]?.partialFingerprints['usertwinFindingId/v1']).toBe('f-1');
    expect(run.results[0]?.locations[0]?.logicalLocations[0]?.fullyQualifiedName).toBe('/checkout > button "Pay <now>"');
    expect(run.results[0]?.message.text).toContain('2 of 3 sessions affected');
  });

  it('is a valid empty log when there are no findings', () => {
    const log = JSON.parse(findingsToSarif([])) as { runs: { results: unknown[]; tool: { driver: { rules: unknown[] } } }[] };
    expect(log.runs[0]?.results).toEqual([]);
    expect(log.runs[0]?.tool.driver.rules).toEqual([]);
  });
});

describe('diff reports', () => {
  const diff: FindingsDiff = {
    added: [finding({ id: 'n', severity: 'HIGH', title: 'New <bad>' })],
    resolved: [finding({ id: 'r', severity: 'MEDIUM', title: 'Gone' })],
    worse: [{ before: finding({ id: 'w', severity: 'LOW' }), after: finding({ id: 'w', severity: 'HIGH', title: 'Worse one' }) }],
    improved: [{ before: finding({ id: 'i', severity: 'HIGH' }), after: finding({ id: 'i', severity: 'LOW', title: 'Better' }) }],
    unchanged: [{ before: finding({ id: 'u', severity: 'LOW' }), after: finding({ id: 'u', severity: 'LOW', title: 'Same' }) }],
    completion: { baseline: 1, current: 0.5, delta: -0.5 },
    newHigh: [],
    regression: true,
  };

  it('writes failing JUnit cases for completion, new and worse findings and passing cases for the rest', () => {
    const xml = diffToJunit(diff);
    expect(xml).toContain('<testsuite name="usertwin-diff" tests="6" failures="3" errors="0" skipped="0">');
    expect(xml).toContain('<failure type="COMPLETION" message="Completion rate fell">Completion 100% -&gt; 50%</failure>');
    expect(xml).toContain('name="new [HIGH] New &lt;bad&gt;"');
    expect(xml).toContain('message="Severity rose LOW -&gt; HIGH: Worse one"');
    expect(xml).toContain('<testcase classname="usertwin.diff.resolved" name="resolved [MEDIUM] Gone">\n  </testcase>');
    expect(xml.match(/<failure /g)).toHaveLength(3);
  });

  it('passes everything for a clean diff', () => {
    const xml = diffToJunit({ ...diff, added: [], worse: [], regression: false, completion: { baseline: 1, current: 1, delta: 0 } });
    expect(xml).toContain('failures="0"');
    expect(xml).not.toContain('<failure');
  });

  it('writes SARIF results with a baseline state per finding', () => {
    const log = JSON.parse(diffToSarif(diff)) as { version: string; runs: { results: { baselineState: string; level: string; partialFingerprints: Record<string, string>; message: { text: string } }[] }[] };
    expect(log.version).toBe('2.1.0');
    const results = log.runs[0]?.results ?? [];
    expect(results.map((r) => [r.partialFingerprints['usertwinFindingId/v1'], r.baselineState])).toEqual([
      ['n', 'new'],
      ['w', 'updated'],
      ['r', 'absent'],
      ['i', 'unchanged'],
      ['u', 'unchanged'],
    ]);
    expect(results[1]?.message.text).toContain('Severity rose from LOW to HIGH.');
    expect(results[1]?.level).toBe('error');
  });
});

describe('replayToAnnotations', () => {
  const base = { source: '/s/a.json', replayId: 'a-replay', baseUrl: undefined, steps: 4, matched: 2, divergedAt: 2, reason: undefined };
  it('prints nothing for a reproduced replay', () => {
    expect(replayToAnnotations({ ...base, reproduced: true, matched: 4, divergedAt: undefined })).toEqual([]);
  });
  it('prints one error naming the step, the reason and the target, escaped for the command syntax', () => {
    const [line, ...rest] = replayToAnnotations({ ...base, reproduced: false, baseUrl: 'https://pr-1.dev', reason: 'no element matches\n100% of tries' });
    expect(rest).toEqual([]);
    expect(line).toBe('::error title=UX replay diverged::diverged at step 2 after 2/4 matching steps against https://pr-1.dev: no element matches%0A100%25 of tries (recording /s/a.json)');
  });
  it('falls back to step 0 and an unknown reason', () => {
    const [line] = replayToAnnotations({ ...base, reproduced: false, divergedAt: undefined });
    expect(line).toContain('diverged at step 0');
    expect(line).toContain('unknown reason');
  });
});

describe('replayToJunit', () => {
  const base = { source: '/s/a.json', replayId: 'a-replay', baseUrl: undefined, steps: 4, matched: 4, divergedAt: undefined, reason: undefined };
  it('passes when the session was reproduced', () => {
    const xml = replayToJunit({ ...base, reproduced: true });
    expect(xml).toContain('tests="1" failures="0"');
    expect(xml).toContain('name="replay a"/>');
    expect(xml).not.toContain('<failure');
  });
  it('fails with the step and reason, escaping markup', () => {
    const xml = replayToJunit({ ...base, reproduced: false, matched: 2, divergedAt: 2, reason: 'no <button> "Pay" & more', baseUrl: 'https://x.dev' });
    expect(xml).toContain('failures="1"');
    expect(xml).toContain('against https://x.dev');
    expect(xml).toContain('diverged at step 2 after 2/4 matching steps');
    expect(xml).toContain('no &lt;button&gt; &quot;Pay&quot; &amp; more');
  });
});

describe('runToJunit', () => {
  const session = (over: Record<string, unknown>) => ({
    id: 'novice-1',
    task: 'buy <it>',
    journey: undefined,
    persona: 'novice',
    status: 'done' as const,
    steps: 4,
    endReason: undefined,
    signals: {},
    ...over,
  });
  const run = (sessions: ReturnType<typeof session>[], over: Record<string, unknown> = {}) => ({ url: 'https://shop.test', sessions, skippedForBudget: 0, skippedTasks: 0, ...over });

  it('passes a completed session and fails one that gave up, with the reason and signals', () => {
    const xml = runToJunit(run([session({}), session({ id: 'skimmer-1', persona: 'skimmer', status: 'gave_up', steps: 7, endReason: 'nothing "works"', signals: { give_up: 1, dead_click: 2 } })]));
    expect(xml).toContain('<testsuite name="usertwin run" tests="2" failures="1" errors="0" skipped="0">');
    expect(xml).toContain('<testcase classname="usertwin.run.novice" name="[novice] buy &lt;it&gt; (novice-1)"/>');
    expect(xml).toContain('<failure type="gave_up" message="gave_up after 7 steps: nothing &quot;works&quot;">');
    expect(xml).toContain('signals: give_up x1, dead_click x2');
    expect(xml).toContain('url: https://shop.test');
  });

  it('adds a failed case when sessions were skipped, so the run is not reported green', () => {
    const xml = runToJunit(run([session({})], { skippedForBudget: 2, skippedTasks: 1 }));
    expect(xml).toContain('tests="2" failures="1"');
    expect(xml).toContain('name="all planned sessions ran"');
    expect(xml).toContain('2 session(s) skipped by --max-tokens');
    expect(xml).toContain('1 journey task(s) not run');
  });

  it('is a valid empty suite when nothing ran', () => {
    expect(runToJunit(run([]))).toContain('<testsuite name="usertwin run" tests="0" failures="0" errors="0" skipped="0">');
  });
});

describe('compareToJunit', () => {
  const side = (status: 'done' | 'gave_up', over: Record<string, unknown> = {}) => ({
    run: { url: 'https://x.test', sessions: [{ id: 'novice-1', task: 't', journey: undefined, persona: 'novice', status, steps: 3, endReason: undefined, signals: {} }], skippedForBudget: 0, skippedTasks: 0, ...over },
  });

  it('tags each design and adds a gate case only when asked for', () => {
    const base = { a: side('done'), b: side('gave_up'), failIfWorse: false, gateFailed: false, reason: 'A did better' };
    const plain = compareToJunit(base);
    expect(plain).toContain('<testsuite name="usertwin compare" tests="2" failures="1"');
    expect(plain).toContain('name="[A][novice] t (novice-1)"/>');
    expect(plain).toContain('classname="usertwin.compare.B.novice" name="[B][novice] t (novice-1)"');
    expect(plain).not.toContain('baseline A');
    const gated = compareToJunit({ ...base, failIfWorse: true, gateFailed: true });
    expect(gated).toContain('tests="3" failures="2"');
    expect(gated).toContain('<failure type="worse-than-baseline" message="Design A, the baseline, did better than design B, the candidate">A did better</failure>');
  });

  it('reports sessions that never ran as a failed case of their own side', () => {
    const xml = compareToJunit({ a: side('done'), b: side('done', { skippedForBudget: 1 }), failIfWorse: false, gateFailed: false, reason: '' });
    expect(xml).toContain('name="[B] all planned sessions ran"');
    expect(xml).not.toContain('name="[A] all planned sessions ran"');
  });
});
