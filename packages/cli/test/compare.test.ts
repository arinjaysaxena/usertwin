import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ConfigError, ScriptedModel, serveStatic, type StaticServer } from '@usertwin/core';
import { decideLeader, main, parseCli, type SideResult } from '../src/index.js';

const APPS = fileURLToPath(new URL('../../../test/apps/', import.meta.url));
const done = { action: 'done', summary: 'finished', think_aloud: 'that was easy' } as const;
const giveUp = { action: 'give_up', reason: 'nothing works', think_aloud: 'I am lost' } as const;

let server: StaticServer;
let root: string;
beforeAll(async () => {
  server = await serveStatic(APPS);
});
afterAll(async () => {
  await server.close();
});
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'usertwin-compare-'));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

function capture() {
  const out: string[] = [];
  const err: string[] = [];
  return { out, err, io: { out: (l: string) => out.push(l), err: (l: string) => err.push(l), env: {} as Record<string, string> } };
}

function side(over: Partial<SideResult>): SideResult {
  return {
    side: 'A',
    url: 'http://a.test',
    sessionsDir: '/s',
    findingsFile: '/f',
    run: {} as SideResult['run'],
    sessions: 4,
    completed: 2,
    completionRate: 0.5,
    medianSteps: 5,
    signals: {},
    findings: { HIGH: 0, MEDIUM: 0, LOW: 0 },
    ...over,
  };
}

describe('parseCli compare', () => {
  it('takes two URLs and the run options, and defaults the output directory', () => {
    const parsed = parseCli(['compare', 'http://a.test', 'http://b.test', '--task', 'sign up', '--personas', 'novice,skimmer', '--runs', '2']);
    expect(parsed.command).toBe('compare');
    if (parsed.command !== 'compare') return;
    expect([parsed.args.urlA, parsed.args.urlB]).toEqual(['http://a.test', 'http://b.test']);
    expect(parsed.args.out).toBe('.usertwin/compare');
    expect(parsed.args.runs).toBe(2);
    expect(parsed.args.personas.map((p) => p.id)).toEqual(['novice', 'skimmer']);
  });

  it('refuses one URL, three URLs and non-http addresses', () => {
    expect(() => parseCli(['compare', 'http://a.test', '--task', 't'])).toThrow(ConfigError);
    expect(() => parseCli(['compare', 'http://a.test', 'http://b.test', 'http://c.test', '--task', 't'])).toThrow(/exactly two/);
    expect(() => parseCli(['compare', 'http://a.test', 'ftp://b.test', '--task', 't'])).toThrow(/http/);
    expect(() => parseCli(['compare', 'http://a.test', 'http://b.test'])).toThrow(/--task/);
  });

  it('takes --summary and --fail-if-worse, and refuses what only run supports', () => {
    const parsed = parseCli(['compare', 'http://a.test', 'http://b.test', '--task', 't', '--summary', 'out/summary.md', '--fail-if-worse']);
    expect(parsed.command === 'compare' && [parsed.args.summary, parsed.args.failIfWorse]).toEqual(['out/summary.md', true]);
    const plain = parseCli(['compare', 'http://a.test', 'http://b.test', '--task', 't']);
    expect(plain.command === 'compare' && [plain.args.summary, plain.args.failIfWorse]).toEqual([undefined, false]);
    expect(() => parseCli(['compare', 'http://a.test', 'http://b.test', '--task', 't', '--dry-run', '--junit', 'x.xml'])).toThrow(/--dry-run/);
    expect(() => parseCli(['run', 'http://a.test', '--task', 't', '--fail-if-worse'])).toThrow(ConfigError);
    expect(() => parseCli(['compare', 'http://a.test', 'http://b.test', '--task', 't', '--summary', 's.md', '--dry-run'])).toThrow(/--dry-run/);
  });

  it('leaves run unchanged: one URL, the old default output', () => {
    const parsed = parseCli(['run', 'http://a.test', '--task', 't']);
    expect(parsed.command === 'run' && parsed.args.out).toBe('.usertwin/sessions');
    expect(() => parseCli(['run', 'http://a.test', 'http://b.test', '--task', 't'])).toThrow(ConfigError);
  });
});

describe('decideLeader', () => {
  it('prefers the higher completion rate', () => {
    expect(decideLeader(side({}), side({ side: 'B', completionRate: 0.75 })).leader).toBe('B');
    expect(decideLeader(side({ completionRate: 1 }), side({ side: 'B' })).leader).toBe('A');
  });

  it('breaks a completion tie on severity-weighted findings, and calls equal results a tie', () => {
    const heavy = side({ findings: { HIGH: 1, MEDIUM: 0, LOW: 0 } });
    const light = side({ side: 'B', findings: { HIGH: 0, MEDIUM: 1, LOW: 0 } });
    expect(decideLeader(heavy, light)).toMatchObject({ leader: 'B' });
    expect(decideLeader(side({}), side({ side: 'B' })).leader).toBe('tie');
  });

  it('does not pick a winner when a side ran nothing', () => {
    expect(decideLeader(side({ sessions: 0, completionRate: 0 }), side({ side: 'B', completionRate: 1 })).leader).toBe('tie');
  });
});

describe('usertwin compare', () => {
  it('runs both designs, keeps their sessions apart and names the better one', async () => {
    const c = capture();
    // One shared script: the A session completes the task, the B session gives up.
    const model = new ScriptedModel([done, giveUp]);
    const code = await main(['compare', `${server.url}/disabled-button/`, `${server.url}/disabled-button/`, '--task', 'order', '--out', root, '--json'], {
      ...c.io,
      deps: { llm: () => model },
    });
    expect(code).toBe(1);
    const summary = JSON.parse(c.out.join('\n')) as { a: { completed: number; sessions: number }; b: { completed: number; sessions: number }; leader: string; completionDelta: number; file: string };
    expect([summary.a.completed, summary.a.sessions]).toEqual([1, 1]);
    expect([summary.b.completed, summary.b.sessions]).toEqual([0, 1]);
    expect(summary.leader).toBe('A');
    expect(summary.completionDelta).toBe(-1);
    const saved = JSON.parse(await readFile(join(root, 'compare.json'), 'utf8')) as { leader: string };
    expect(saved.leader).toBe('A');
    for (const s of ['a', 'b']) {
      const findings = JSON.parse(await readFile(join(root, s, 'findings.json'), 'utf8')) as { sessions: { total: number } };
      expect(findings.sessions.total).toBe(1);
    }
  });

  it('prints a side-by-side summary in plain text', async () => {
    const c = capture();
    const model = new ScriptedModel([giveUp, done]);
    const code = await main(['compare', `${server.url}/disabled-button/`, `${server.url}/disabled-button/`, '--task', 'order', '--out', root], {
      ...c.io,
      deps: { llm: () => model },
    });
    expect(code).toBe(1);
    const text = c.out.join('\n');
    expect(text).toContain('Sessions        done');
    expect(text).toMatch(/B is better: B completed 100% of sessions against 0%/);
    expect(text).toContain('compare.json');
  });

  it('exits 0 when every session on both designs completes, with a tie', async () => {
    const c = capture();
    const code = await main(['compare', `${server.url}/disabled-button/`, `${server.url}/low-contrast/`, '--task', 'order', '--out', root], {
      ...c.io,
      deps: { llm: () => new ScriptedModel([done]) },
    });
    expect(code).toBe(0);
    expect(c.out.join('\n')).toMatch(/Tie:|is better:/);
  });

  it('appends the comparison to the --summary file as Markdown', async () => {
    const c = capture();
    const summaryFile = join(root, 'ci', 'summary.md');
    const model = new ScriptedModel([done, giveUp]);
    await main(['compare', `${server.url}/disabled-button/`, `${server.url}/disabled-button/`, '--task', 'order', '--out', root, '--summary', summaryFile], {
      ...c.io,
      deps: { llm: () => model },
    });
    const md = await readFile(summaryFile, 'utf8');
    expect(md).toContain('## usertwin compare');
    expect(md).toContain('**A is better**: A completed 100% of sessions against 0%');
    expect(md).toContain('| A | `' + server.url + '/disabled-button/` | 1 of 1 (100%) |');
    expect(md).toContain('| B | `' + server.url + '/disabled-button/` | 0 of 1 (0%) |');
    expect(c.out.join('\n')).toContain(`Summary appended to: ${summaryFile}`);
    const saved = JSON.parse(await readFile(join(root, 'compare.json'), 'utf8')) as { summaryFile: string };
    expect(saved.summaryFile).toBe(summaryFile);
  });

  it('--fail-if-worse reports the gate when the baseline did better, and not when the candidate did', async () => {
    const worse = capture();
    let scripted = new ScriptedModel([done, giveUp]);
    const aWins = await main(['compare', `${server.url}/disabled-button/`, `${server.url}/disabled-button/`, '--task', 'order', '--out', join(root, 'x'), '--fail-if-worse', '--json'], {
      ...worse.io,
      deps: { llm: () => scripted },
    });
    expect(aWins).toBe(1);
    expect((JSON.parse(worse.out.join('\n')) as { gateFailed: boolean }).gateFailed).toBe(true);

    const better = capture();
    scripted = new ScriptedModel([giveUp, done]);
    await main(['compare', `${server.url}/disabled-button/`, `${server.url}/disabled-button/`, '--task', 'order', '--out', join(root, 'y'), '--fail-if-worse'], {
      ...better.io,
      deps: { llm: () => scripted },
    });
    expect(better.out.join('\n')).not.toContain('Failing: --fail-if-worse');

    const plain = capture();
    scripted = new ScriptedModel([done, giveUp]);
    await main(['compare', `${server.url}/disabled-button/`, `${server.url}/disabled-button/`, '--task', 'order', '--out', join(root, 'z')], {
      ...plain.io,
      deps: { llm: () => scripted },
    });
    expect(plain.out.join('\n')).not.toContain('Failing: --fail-if-worse');
  });

  it('writes both designs as a JUnit report, with the --fail-if-worse gate as a case', async () => {
    const junit = join(root, 'ci', 'compare.xml');
    const c = capture();
    const model = new ScriptedModel([done, giveUp]);
    const code = await main(['compare', `${server.url}/disabled-button/`, `${server.url}/disabled-button/`, '--task', 'order', '--out', root, '--junit', junit, '--fail-if-worse', '--json'], {
      ...c.io,
      deps: { llm: () => model },
    });
    expect(code).toBe(1);
    const xml = await readFile(junit, 'utf8');
    expect(xml).toContain('<testsuite name="usertwin compare" tests="3" failures="2"');
    expect(xml).toContain('<testcase classname="usertwin.compare.A.novice" name="[A][novice] order (');
    expect(xml).toContain('type="gave_up"');
    expect(xml).toContain('<testcase classname="usertwin.compare" name="candidate B is not worse than baseline A">');
    expect(xml).toContain('type="worse-than-baseline"');
    const saved = JSON.parse(c.out.join('\n')) as { junit: string; failIfWorse: boolean };
    expect(saved).toMatchObject({ junit, failIfWorse: true });
  });

  it('reports a passing gate and no gate case without --fail-if-worse', async () => {
    const withGate = join(root, 'gate.xml');
    const gateModel = new ScriptedModel([giveUp, done]);
    await main(['compare', `${server.url}/disabled-button/`, `${server.url}/disabled-button/`, '--task', 'order', '--out', join(root, 'g'), '--junit', withGate, '--fail-if-worse'], {
      ...capture().io,
      deps: { llm: () => gateModel },
    });
    const gated = await readFile(withGate, 'utf8');
    expect(gated).toContain('name="candidate B is not worse than baseline A"/>');
    const plain = join(root, 'plain.xml');
    const c = capture();
    const plainModel = new ScriptedModel([done, done]);
    await main(['compare', `${server.url}/disabled-button/`, `${server.url}/disabled-button/`, '--task', 'order', '--out', join(root, 'p'), '--junit', plain], {
      ...c.io,
      deps: { llm: () => plainModel },
    });
    const xml = await readFile(plain, 'utf8');
    expect(xml).toContain('tests="2" failures="0"');
    expect(xml).not.toContain('candidate B');
    expect(c.out.join('\n')).toContain(`JUnit report: ${plain}`);
  });

  it('prints why --fail-if-worse failed in plain text', async () => {
    const c = capture();
    const scripted = new ScriptedModel([done, giveUp]);
    await main(['compare', `${server.url}/disabled-button/`, `${server.url}/disabled-button/`, '--task', 'order', '--out', root, '--fail-if-worse'], {
      ...c.io,
      deps: { llm: () => scripted },
    });
    expect(c.out.join('\n')).toContain('Failing: --fail-if-worse and A, the baseline, did better than B, the candidate.');
  });

  it('plans both designs with --dry-run and runs nothing', async () => {
    const c = capture();
    const code = await main(['compare', `${server.url}/disabled-button/`, `${server.url}/low-contrast/`, '--task', 'order', '--out', root, '--runs', '2', '--dry-run'], {
      ...c.io,
      deps: { launch: () => Promise.reject(new Error('should not launch')) },
    });
    expect(code).toBe(0);
    expect(c.out.join('\n')).toContain('Dry run: 2 session(s) planned on each design');
  });
});
