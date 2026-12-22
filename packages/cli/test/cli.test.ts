import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { LlmError, ScriptedModel, getPersona, loadSessions, serveStatic, type ChatMessage, type Llm, type StaticServer } from '@usertwin/core';
import { main } from '../src/index.js';

const APPS = fileURLToPath(new URL('../../../test/apps/', import.meta.url));

let server: StaticServer;
let root: string;
let dir: string;
beforeAll(async () => {
  server = await serveStatic(APPS);
});
afterAll(async () => {
  await server.close();
});
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'usertwin-cli-'));
  dir = join(root, 'sessions');
  await mkdir(dir);
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

function capture() {
  const out: string[] = [];
  const err: string[] = [];
  return { out, err, io: { out: (l: string) => out.push(l), err: (l: string) => err.push(l), env: {} as Record<string, string> } };
}

const giveUp = { action: 'give_up', reason: 'nothing works', think_aloud: 'I am lost' } as const;

describe('usertwin CLI', () => {
  it('prints usage and exits 0 for help', async () => {
    const c = capture();
    expect(await main(['help'], c.io)).toBe(0);
    expect(c.out.join('\n')).toContain('usertwin run <url>');
  });

  it('lists every built-in persona', async () => {
    const c = capture();
    expect(await main(['personas'], c.io)).toBe(0);
    for (const id of ['novice', 'skimmer', 'low-vision', 'mobile-impatient']) expect(c.out.join('\n')).toContain(id);
  });

  describe('persona commands', () => {
    const teacher = {
      ...getPersona('novice'),
      id: 'teacher',
      name: 'Retired teacher',
      device: { viewport: { width: 820, height: 1180 }, touch: true },
    };

    it('authors a persona with the model and writes it to a file that run accepts', async () => {
      const c = capture();
      const file = join(root, 'personas', 'teacher.json');
      const code = await main(['persona', 'new', 'a retired teacher on a tablet', '--out', file], {
        ...c.io,
        deps: { llm: () => new ScriptedModel([{ raw: JSON.stringify(teacher) }]) },
      });
      expect(code).toBe(0);
      expect(c.out.join('\n')).toContain('--persona-file');
      expect(JSON.parse(await readFile(file, 'utf8'))).toEqual(teacher);

      const run = capture();
      const runCode = await main(['run', `${server.url}/disabled-button/`, '--task', 't', '--persona-file', file, '--out', dir], {
        ...run.io,
        deps: { llm: () => new ScriptedModel([giveUp]) },
      });
      expect(runCode).toBe(1);
      expect((await loadSessions(dir)).map((s) => s.persona)).toEqual(['teacher']);
    });

    it('prints the persona as JSON when no output file is given', async () => {
      const c = capture();
      const code = await main(['persona', 'new', 'a retired teacher on a tablet', '--json'], {
        ...c.io,
        deps: { llm: () => new ScriptedModel([{ raw: JSON.stringify(teacher) }]) },
      });
      expect(code).toBe(0);
      expect(JSON.parse(c.out.join('\n'))).toEqual(teacher);
    });

    it('exits 2 when the model keeps producing invalid personas', async () => {
      const c = capture();
      const code = await main(['persona', 'new', 'a retired teacher on a tablet'], {
        ...c.io,
        deps: { llm: () => new ScriptedModel([{ raw: 'nope' }, { raw: 'nope' }, { raw: 'nope' }]) },
      });
      expect(code).toBe(2);
      expect(c.err.join('\n')).toContain('after 3 attempts');
    });

    it('checks persona files and reports each problem', async () => {
      const good = join(root, 'good.json');
      const bad = join(root, 'bad.json');
      await writeFile(good, JSON.stringify(teacher));
      await writeFile(bad, JSON.stringify({ ...teacher, patience: 0 }));
      const ok = capture();
      expect(await main(['persona', 'check', good], ok.io)).toBe(0);
      expect(ok.out.join('\n')).toContain('ok ');
      expect(ok.out.join('\n')).toContain('teacher - Retired teacher');
      const both = capture();
      expect(await main(['persona', 'check', good, bad], both.io)).toBe(2);
      expect(both.err.join('\n')).toMatch(/invalid Persona file .*bad\.json.*patience/);
      const json = capture();
      expect(await main(['persona', 'check', good, '--json'], json.io)).toBe(0);
      expect(JSON.parse(json.out.join('\n'))).toEqual([{ file: good, ok: true, personas: ['teacher'] }]);
    });
  });

  it('exits 2 with a clear message for usage errors', async () => {
    const c = capture();
    expect(await main(['run', 'http://x.test'], c.io)).toBe(2);
    expect(c.err.join('\n')).toContain('--task is required');
    expect(c.out).toHaveLength(0);
  });

  it('runs sessions end to end, records trajectories and exits 1 when the user gives up', async () => {
    const c = capture();
    const code = await main(
      ['run', `${server.url}/disabled-button/`, '--task', 'Complete the checkout', '--personas', 'novice,skimmer', '--out', dir],
      { ...c.io, deps: { llm: () => new ScriptedModel([giveUp, giveUp]) } },
    );
    expect(code).toBe(1);
    const text = c.out.join('\n');
    expect(text).toContain('2 sessions · 0 completed · 2 gave up');
    expect(text).toContain('[1/2] novice starting');
    const sessions = await loadSessions(dir);
    expect(sessions.map((s) => s.persona).sort()).toEqual(['novice', 'skimmer']);
    expect(sessions.every((s) => s.status === 'gave_up' && s.steps.length === 1)).toBe(true);
  });

  it('exits 0 when every session completes the task', async () => {
    const c = capture();
    const done = { action: 'done', summary: 'already there', think_aloud: 'looks fine' } as const;
    const code = await main(['run', `${server.url}/disabled-button/`, '--task', 't', '--out', dir], {
      ...c.io,
      deps: { llm: () => new ScriptedModel([done]) },
    });
    expect(code).toBe(0);
    expect(c.out.join('\n')).toContain('1 sessions · 1 completed');
  });

  it('runs several --task flags as a journey and stops at the first task that is not completed', async () => {
    const c = capture();
    const done = { action: 'done', summary: 'first done', think_aloud: 'ok' } as const;
    const url = `${server.url}/disabled-button/`;
    const code = await main(['run', url, '--task', 'one', '--task', 'two', '--task', 'three', '--out', dir, '--json'], {
      ...c.io,
      deps: { llm: () => new ScriptedModel([done, giveUp]) },
    });
    expect(code).toBe(1);
    const summary = JSON.parse(c.out.join('\n')) as { task: string; tasks: string[]; skippedTasks: number; sessions: { task: string; journey: string; status: string }[] };
    expect(summary.tasks).toEqual(['one', 'two', 'three']);
    expect(summary.task).toBe('one → two → three');
    expect(summary.sessions.map((s) => [s.task, s.status])).toEqual([
      ['one', 'done'],
      ['two', 'gave_up'],
    ]);
    expect(new Set(summary.sessions.map((s) => s.journey)).size).toBe(1);
    expect(summary.skippedTasks).toBe(1);
    const stored = await loadSessions(dir);
    expect(stored.map((s) => s.journey?.position).sort()).toEqual([1, 2]);
    expect(stored.every((s) => s.journey?.of === 3)).toBe(true);
  });

  it('refuses to replay a later task of a journey on its own', async () => {
    const c = capture();
    const done = { action: 'done', summary: 'ok', think_aloud: 'ok' } as const;
    await main(['run', `${server.url}/disabled-button/`, '--task', 'one', '--task', 'two', '--out', dir], {
      ...c.io,
      deps: { llm: () => new ScriptedModel([done, done]) },
    });
    const second = (await loadSessions(dir)).find((s) => s.journey?.position === 2);
    expect(second).toBeDefined();
    const r = capture();
    const code = await main(['replay', second?.id ?? '', '--sessions', dir, '--out', join(root, 'replays')], r.io);
    expect(code).toBe(2);
    expect(r.err.join('\n')).toContain('task 2 of 2');
  });

  it('emits machine-readable JSON with progress on stderr', async () => {
    const c = capture();
    const code = await main(['run', `${server.url}/disabled-button/`, '--task', 't', '--out', dir, '--json'], {
      ...c.io,
      deps: { llm: () => new ScriptedModel([giveUp]) },
    });
    expect(code).toBe(1);
    const summary = JSON.parse(c.out.join('\n')) as { sessions: { status: string; signals: Record<string, number> }[]; exitCode: number };
    expect(summary.exitCode).toBe(1);
    expect(summary.sessions[0]).toMatchObject({ status: 'gave_up', signals: { give_up: 1 } });
    expect(c.err.join('\n')).toContain('novice starting');
  });

  it('writes a JUnit report and appends a Markdown summary for a run, creating parent directories', async () => {
    const junit = join(root, 'nested', 'run.xml');
    const summary = join(root, 'nested', 'summary.md');
    for (let i = 0; i < 2; i++) {
      const c = capture();
      const code = await main(['run', `${server.url}/disabled-button/`, '--task', 't', '--out', dir, '--junit', junit, '--summary', summary], {
        ...c.io,
        deps: { llm: () => new ScriptedModel([giveUp]) },
      });
      expect(code).toBe(1);
      expect(c.out.join('\n')).toContain(`JUnit report: ${junit}`);
      expect(c.out.join('\n')).toContain(`Summary appended to: ${summary}`);
    }
    const xml = await readFile(junit, 'utf8');
    expect(xml).toContain('<testsuite name="usertwin run" tests="1" failures="1"');
    expect(xml).toContain('type="gave_up"');
    const markdown = await readFile(summary, 'utf8');
    expect(markdown.match(/## usertwin run/g)).toHaveLength(2); // appended, not overwritten
    expect(markdown).toContain('0 of 1 sessions completed');
  });

  it('puts the report paths in the --json document', async () => {
    const junit = join(root, 'run.xml');
    const c = capture();
    await main(['run', `${server.url}/disabled-button/`, '--task', 't', '--out', dir, '--json', '--junit', junit], {
      ...c.io,
      deps: { llm: () => new ScriptedModel([giveUp]) },
    });
    expect(JSON.parse(c.out.join('\n')) as { junit: string; summaryFile: null }).toMatchObject({ junit, summaryFile: null });
  });

  it('exits 2 when the report file cannot be written', async () => {
    const blocker = join(root, 'blocker');
    await writeFile(blocker, 'a file, not a directory');
    const c = capture();
    const code = await main(['run', `${server.url}/disabled-button/`, '--task', 't', '--out', dir, '--junit', join(blocker, 'run.xml')], {
      ...c.io,
      deps: { llm: () => new ScriptedModel([giveUp]) },
    });
    expect(code).toBe(2);
  });

  it('rejects --junit with --dry-run and on compare, where it would be ignored', async () => {
    const dry = capture();
    expect(await main(['run', 'http://x.test', '--task', 't', '--dry-run', '--junit', join(root, 'x.xml')], dry.io)).toBe(2);
    expect(dry.err.join('\n')).toContain('--dry-run');
    const compare = capture();
    expect(await main(['compare', 'http://a.test', 'http://b.test', '--task', 't', '--junit', join(root, 'x.xml')], compare.io)).toBe(2);
  });

  it('respects --max-sessions and says what it skipped', async () => {
    const c = capture();
    await main(['run', `${server.url}/disabled-button/`, '--task', 't', '--out', dir, '--runs', '3', '--max-sessions', '1'], {
      ...c.io,
      deps: { llm: () => new ScriptedModel([giveUp]) },
    });
    expect(c.out.join('\n')).toContain('skipping 2 planned session(s)');
    expect((await readdir(dir)).filter((f) => f.endsWith('.json'))).toHaveLength(1);
  });

  it('runs sessions concurrently in separate contexts and keeps the summary in plan order', async () => {
    const c = capture();
    let inFlight = 0;
    let peak = 0;
    const llm: Llm = {
      async chat(_m: ChatMessage[]) {
        inFlight++;
        peak = Math.max(peak, inFlight);
        await new Promise((done) => setTimeout(done, 700));
        inFlight--;
        return JSON.stringify(giveUp);
      },
    };
    const code = await main(['run', `${server.url}/disabled-button/`, '--task', 't', '--out', dir, '--runs', '4', '--concurrency', '2', '--json'], {
      ...c.io,
      deps: { llm: () => llm },
    });
    expect(code).toBe(1);
    expect(peak).toBe(2);
    const summary = JSON.parse(c.out.join('\n')) as { sessions: { id: string; persona: string }[] };
    expect(summary.sessions).toHaveLength(4);
    expect(new Set(summary.sessions.map((s) => s.id)).size).toBe(4);
    expect((await readdir(dir)).filter((f) => f.endsWith('.json'))).toHaveLength(4);
  });

  it('keeps --max-tokens in force across concurrent workers', async () => {
    const c = capture();
    const llm: Llm = { chat: () => Promise.resolve(JSON.stringify(giveUp)) };
    await main(['run', `${server.url}/disabled-button/`, '--task', 't', '--out', dir, '--runs', '5', '--concurrency', '2', '--max-tokens', '1'], {
      ...c.io,
      deps: { llm: () => llm },
    });
    expect(c.out.join('\n')).toMatch(/--max-tokens 1 reached/);
    const ran = (await readdir(dir)).filter((f) => f.endsWith('.json')).length;
    expect(ran).toBeLessThan(5);
    expect(c.out.join('\n')).toContain(`Stopped early: ${String(5 - ran)} session(s) skipped by --max-tokens`);
  });

  it('prints the estimate and, with --dry-run, runs nothing', async () => {
    const c = capture();
    let launched = false;
    const code = await main(['run', `${server.url}/disabled-button/`, '--task', 't', '--out', dir, '--runs', '2', '--dry-run'], {
      ...c.io,
      deps: {
        llm: () => new ScriptedModel([giveUp]),
        launch: () => {
          launched = true;
          return Promise.reject(new Error('should not launch'));
        },
      },
    });
    expect(code).toBe(0);
    expect(launched).toBe(false);
    expect(c.out.join('\n')).toContain('Estimate: 2 session(s)');
    expect(c.out.join('\n')).toContain('Dry run');
    expect(await readdir(dir)).toHaveLength(0);
  });

  it('stops starting sessions once --max-tokens is reached and exits 1', async () => {
    const c = capture();
    const code = await main(['run', `${server.url}/disabled-button/`, '--task', 't', '--out', dir, '--runs', '3', '--max-tokens', '1'], {
      ...c.io,
      deps: { llm: () => new ScriptedModel([giveUp]) },
    });
    expect(code).toBe(1);
    expect(c.out.join('\n')).toContain('--max-tokens 1 reached');
    expect(c.out.join('\n')).toContain('Stopped early: 2 session(s) skipped by --max-tokens');
    expect((await readdir(dir)).filter((f) => f.endsWith('.json'))).toHaveLength(1);
  });

  it('counts an unreachable model as a recorded agent error with exit code 1', async () => {
    const c = capture();
    const llm: Llm = { chat: (_m: ChatMessage[]) => Promise.reject(new LlmError('model endpoint unreachable')) };
    const code = await main(['run', `${server.url}/disabled-button/`, '--task', 't', '--out', dir], { ...c.io, deps: { llm: () => llm } });
    expect(code).toBe(1);
    expect(c.out.join('\n')).toContain('1 agent errors');
    expect(c.out.join('\n')).toContain('model endpoint unreachable');
  });

  it('rejects an invalid USERTWIN_MAX_STEPS with exit code 2', async () => {
    const c = capture();
    c.io.env.USERTWIN_MAX_STEPS = 'abc';
    expect(await main(['run', `${server.url}/disabled-button/`, '--task', 't', '--out', dir], c.io)).toBe(2);
    expect(c.err.join('\n')).toContain('maxSteps must be a positive integer');
  });

  describe('replay', () => {
    const wait = { action: 'wait', think_aloud: 'let me see' } as const;
    const scroll = { action: 'scroll', direction: 'down', amount: 200, think_aloud: 'maybe below' } as const;

    async function recordSession(): Promise<string> {
      const c = capture();
      await main(['run', `${server.url}/disabled-button/`, '--task', 'Complete the checkout', '--out', dir], {
        ...c.io,
        deps: { llm: () => new ScriptedModel([wait, scroll, giveUp]) },
      });
      const [session] = await loadSessions(dir);
      if (!session) throw new Error('no session was recorded');
      return session.id;
    }

    it('reproduces a recorded session without a model and exits 0', async () => {
      const id = await recordSession();
      const out = join(dir, 'replays');
      const c = capture();
      const code = await main(['replay', id, '--sessions', dir, '--out', out], c.io);
      expect(code).toBe(0);
      expect(c.out.join('\n')).toContain('Reproduced 3/3 steps without a model');
      const [replayed] = await loadSessions(out);
      expect(replayed?.id).toBe(`${id}-replay`);
      expect(replayed?.status).toBe('gave_up');
    });

    it('replays against another base url and reports machine-readable output', async () => {
      const id = await recordSession();
      const other = await serveStatic(APPS);
      try {
        const c = capture();
        const code = await main(['replay', join(dir, `${id}.json`), '--url', other.url, '--out', join(dir, 'r2'), '--json'], c.io);
        expect(code).toBe(0);
        const summary = JSON.parse(c.out.join('\n')) as { reproduced: boolean; steps: number; baseUrl: string };
        expect(summary).toMatchObject({ reproduced: true, steps: 3, baseUrl: other.url });
      } finally {
        await other.close();
      }
    });

    it('exits 1 and names the step when the app no longer matches', async () => {
      const id = await recordSession();
      const c = capture();
      const code = await main(['replay', id, '--sessions', dir, '--out', join(dir, 'r3'), '--url', `${server.url}/low-contrast/`], c.io);
      expect(code).toBe(1);
      expect(c.out.join('\n')).toContain('Diverged at step 0');
    });

    it('writes a JUnit report and a Markdown summary for a reproduced and a diverged replay', async () => {
      const id = await recordSession();
      const junit = join(dir, 'nested', 'replay.xml');
      const summary = join(dir, 'nested', 'summary.md');
      const ok = capture();
      expect(await main(['replay', id, '--sessions', dir, '--out', join(dir, 'r4'), '--junit', junit, '--summary', summary], ok.io)).toBe(0);
      expect(ok.out.join('\n')).toContain(`JUnit report: ${junit}`);
      expect(ok.out.join('\n')).toContain(`Summary appended to: ${summary}`);
      expect(await readFile(junit, 'utf8')).toContain('failures="0"');
      const bad = capture();
      const code = await main(['replay', id, '--sessions', dir, '--out', join(dir, 'r5'), '--url', `${server.url}/low-contrast/`, '--junit', junit, '--summary', summary], bad.io);
      expect(code).toBe(1);
      const xml = await readFile(junit, 'utf8');
      expect(xml).toContain('failures="1"');
      expect(xml).toContain('type="replay-diverged"');
      const markdown = await readFile(summary, 'utf8');
      expect(markdown.match(/## usertwin replay/g)).toHaveLength(2);
      expect(markdown).toContain('**Reproduced** 3 of 3 steps');
      expect(markdown).toContain('**Diverged** at step 0');
    });

    it('prints a workflow annotation only when the replay diverged and --annotations is given', async () => {
      const id = await recordSession();
      const ok = capture();
      expect(await main(['replay', id, '--sessions', dir, '--out', join(dir, 'r6'), '--annotations'], ok.io)).toBe(0);
      expect(ok.out.join('\n')).not.toContain('::error');
      const bad = capture();
      expect(await main(['replay', id, '--sessions', dir, '--out', join(dir, 'r7'), '--url', `${server.url}/low-contrast/`, '--annotations'], bad.io)).toBe(1);
      expect(bad.out.join('\n')).toMatch(/::error title=UX replay diverged::diverged at step 0/);
      const quiet = capture();
      await main(['replay', id, '--sessions', dir, '--out', join(dir, 'r8'), '--url', `${server.url}/low-contrast/`], quiet.io);
      expect(quiet.out.join('\n')).not.toContain('::error');
    }, 30_000);

    it('exits 2 when the session does not exist', async () => {
      const c = capture();
      expect(await main(['replay', 'nope', '--sessions', dir], c.io)).toBe(2);
      expect(c.err.join('\n')).toContain('cannot read session');
    });
  });

  describe('report', () => {
    it('writes report.html beside the sessions after a run, with the data and screenshots embedded', async () => {
      const c = capture();
      await main(['run', `${server.url}/disabled-button/`, '--task', 't', '--out', dir], { ...c.io, deps: { llm: () => new ScriptedModel([giveUp]) } });
      const html = await readFile(join(root, 'report.html'), 'utf8');
      expect(html).toContain('window.__USERTWIN_DATA__=');
      expect(html).toContain('data:image/png;base64,');
      expect(c.out.join('\n')).toContain(`Report: ${join(root, 'report.html')}`);
    });

    it('builds a report from existing sessions with the report command', async () => {
      await main(['run', `${server.url}/disabled-button/`, '--task', 't', '--out', dir], { ...capture().io, deps: { llm: () => new ScriptedModel([giveUp]) } });
      const c = capture();
      const file = join(root, 'custom', 'r.html');
      expect(await main(['report', '--sessions', dir, '--out', file, '--json'], c.io)).toBe(0);
      const summary = JSON.parse(c.out.join('\n')) as { sessions: number; screenshots: number };
      expect(summary.sessions).toBe(1);
      expect(summary.screenshots).toBeGreaterThan(0);
      expect((await readFile(file, 'utf8')).length).toBeGreaterThan(1000);
    });

    it('explains what to do when there are no sessions', async () => {
      const c = capture();
      await mkdir(dir, { recursive: true });
      expect(await main(['report', '--sessions', dir, '--out', join(root, 'r.html')], c.io)).toBe(2);
      expect(c.err.join('\n')).toContain('no sessions found');
    });
  });

  describe('findings and diff', () => {
    it('exports findings, and diffs a clean baseline against a failing run', async () => {
      const clean = join(dir, 'clean');
      const broken = join(dir, 'broken');
      const done = { action: 'done', summary: 'checked out', think_aloud: 'looks fine' } as const;
      let c = capture();
      expect(await main(['run', `${server.url}/disabled-button/`, '--task', 't', '--personas', 'novice,skimmer', '--out', clean], { ...c.io, deps: { llm: () => new ScriptedModel([done, done]) } })).toBe(0);
      c = capture();
      expect(await main(['run', `${server.url}/disabled-button/`, '--task', 't', '--personas', 'novice,skimmer', '--out', broken], { ...c.io, deps: { llm: () => new ScriptedModel([giveUp, giveUp]) } })).toBe(1);

      const baselineFile = join(dir, 'baseline.json');
      const currentFile = join(dir, 'current.json');
      c = capture();
      expect(await main(['findings', '--sessions', clean, '--out', baselineFile], c.io)).toBe(0);
      expect(c.out.join('\n')).toContain('2 sessions · 2 completed · 0 HIGH');
      c = capture();
      expect(await main(['findings', '--sessions', broken, '--out', currentFile], c.io)).toBe(0);
      expect(c.out.join('\n')).toContain('2 sessions · 0 completed');

      c = capture();
      expect(await main(['diff', baselineFile, currentFile], c.io)).toBe(1);
      const text = c.out.join('\n');
      expect(text).toContain('Completion 100% -> 0% (-100 pts)');
      expect(text).toContain('New findings');
      expect(text).toContain('Regression');

      c = capture();
      expect(await main(['diff', baselineFile, baselineFile], c.io)).toBe(0);
      expect(c.out.at(-1)).toBe('No regression');

      // --summary appends a Markdown section for the job summary, and appends again rather than overwriting
      const summaryFile = join(dir, 'nested', 'summary.md');
      c = capture();
      expect(await main(['diff', baselineFile, currentFile, '--summary', summaryFile], c.io)).toBe(1);
      expect(c.out.join('\n')).toContain(`Summary appended to: ${summaryFile}`);
      expect(await main(['diff', baselineFile, baselineFile, '--summary', summaryFile], capture().io)).toBe(0);
      const markdown = await readFile(summaryFile, 'utf8');
      expect(markdown.match(/## usertwin diff/g)).toHaveLength(2);
      expect(markdown).toContain('**Regression**');
      expect(markdown).toContain('**No regression**');

      // --annotations prints what got worse as workflow commands, and nothing for a clean diff
      c = capture();
      expect(await main(['diff', baselineFile, currentFile, '--annotations'], c.io)).toBe(1);
      expect(c.out[0]).toMatch(/^::error title=UX regression%3A completion rate fell::Completion 100%25 -> 0%25$/);
      expect(c.out.some((line) => /^::(error|warning|notice) title=New UX /.test(line))).toBe(true);
      c = capture();
      expect(await main(['diff', baselineFile, baselineFile, '--annotations'], c.io)).toBe(0);
      expect(c.out.join('\n')).not.toContain('::');
      expect(await main(['diff', baselineFile, currentFile, '--annotations', '--json'], capture().io)).toBe(2);

      // --junit and --sarif write the diff for CI test views and code scanning
      const diffJunit = join(dir, 'diff-reports', 'diff.xml');
      const diffSarif = join(dir, 'diff-reports', 'diff.sarif');
      c = capture();
      expect(await main(['diff', baselineFile, currentFile, '--junit', diffJunit, '--sarif', diffSarif], c.io)).toBe(1);
      expect(c.out.join('\n')).toContain(`JUnit report: ${diffJunit}`);
      expect(c.out.join('\n')).toContain(`SARIF log: ${diffSarif}`);
      expect(await readFile(diffJunit, 'utf8')).toContain('<failure type="COMPLETION"');
      const diffLog = JSON.parse(await readFile(diffSarif, 'utf8')) as { runs: { results: { baselineState: string }[] }[] };
      expect(diffLog.runs[0]?.results.some((r) => r.baselineState === 'new')).toBe(true);
      c = capture();
      expect(await main(['diff', baselineFile, baselineFile, '--junit', diffJunit, '--json'], c.io)).toBe(0);
      expect(JSON.parse(c.out.join('\n')) as { junit: string }).toMatchObject({ junit: diffJunit });
      expect(await readFile(diffJunit, 'utf8')).toContain('failures="0"');

      c = capture();
      expect(await main(['diff', currentFile, baselineFile, '--json'], c.io)).toBe(0);
      expect(JSON.parse(c.out.join('\n')) as { regression: boolean; exitCode: number }).toMatchObject({ regression: false, exitCode: 0 });

      // --fail-on gates a single run without a baseline: findings still get written either way
      c = capture();
      expect(await main(['findings', '--sessions', clean, '--out', baselineFile, '--fail-on', 'LOW'], c.io)).toBe(0);
      expect(c.out.join('\n')).not.toContain('Failing');
      c = capture();
      expect(await main(['findings', '--sessions', broken, '--out', currentFile, '--fail-on', 'low'], c.io)).toBe(1);
      expect(c.out.join('\n')).toContain('Failing: found at least one LOW or higher finding (--fail-on LOW)');
      const written = JSON.parse(await readFile(currentFile, 'utf8')) as { findings: unknown[] };
      expect(written.findings.length).toBeGreaterThan(0);
      c = capture();
      expect(await main(['findings', '--sessions', broken, '--out', currentFile, '--fail-on', 'LOW', '--json'], c.io)).toBe(1);
      expect(JSON.parse(c.out.join('\n')) as { failOn: string; exitCode: number }).toMatchObject({ failOn: 'LOW', exitCode: 1 });
    });

    it('writes a JUnit report next to the findings file', async () => {
      const broken = join(dir, 'broken-junit');
      let c = capture();
      expect(await main(['run', `${server.url}/disabled-button/`, '--task', 't', '--personas', 'novice,skimmer', '--out', broken], { ...c.io, deps: { llm: () => new ScriptedModel([giveUp, giveUp]) } })).toBe(1);
      const junitFile = join(dir, 'reports', 'usertwin.xml');
      c = capture();
      expect(await main(['findings', '--sessions', broken, '--out', join(dir, 'junit-findings.json'), '--junit', junitFile], c.io)).toBe(0);
      expect(c.out.join('\n')).toContain(`JUnit report: ${junitFile}`);
      const xml = await readFile(junitFile, 'utf8');
      expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>')).toBe(true);
      expect(xml).toMatch(/<testsuite name="usertwin" tests="[1-9]\d*" failures="[1-9]\d*"/);
      expect(xml).toContain('<failure type=');
      c = capture();
      expect(await main(['findings', '--sessions', broken, '--out', join(dir, 'junit-findings.json'), '--junit', junitFile, '--json'], c.io)).toBe(0);
      expect(JSON.parse(c.out.join('\n')) as { junit: string }).toMatchObject({ junit: junitFile });
    });

    it('writes a SARIF log with --sarif', async () => {
      const broken = join(dir, 'broken-sarif');
      let c = capture();
      expect(await main(['run', `${server.url}/disabled-button/`, '--task', 't', '--personas', 'novice,skimmer', '--out', broken], { ...c.io, deps: { llm: () => new ScriptedModel([giveUp, giveUp]) } })).toBe(1);
      const sarifFile = join(dir, 'reports', 'usertwin.sarif');
      c = capture();
      expect(await main(['findings', '--sessions', broken, '--out', join(dir, 'sarif-findings.json'), '--sarif', sarifFile], c.io)).toBe(0);
      expect(c.out.join('\n')).toContain(`SARIF log: ${sarifFile}`);
      const log = JSON.parse(await readFile(sarifFile, 'utf8')) as { version: string; runs: { results: unknown[] }[] };
      expect(log.version).toBe('2.1.0');
      expect(log.runs[0]?.results.length).toBeGreaterThan(0);
      c = capture();
      expect(await main(['findings', '--sessions', broken, '--out', join(dir, 'sarif-findings.json'), '--sarif', sarifFile, '--json'], c.io)).toBe(0);
      expect(JSON.parse(c.out.join('\n')) as { sarif: string }).toMatchObject({ sarif: sarifFile });
    });

    it('prints GitHub annotations for each finding with --annotations', async () => {
      const broken = join(dir, 'broken-annotations');
      let c = capture();
      expect(await main(['run', `${server.url}/disabled-button/`, '--task', 't', '--personas', 'novice,skimmer', '--out', broken], { ...c.io, deps: { llm: () => new ScriptedModel([giveUp, giveUp]) } })).toBe(1);
      const out = join(dir, 'annotations-findings.json');
      c = capture();
      expect(await main(['findings', '--sessions', broken, '--out', out, '--annotations'], c.io)).toBe(0);
      const annotations = c.out.filter((line) => /^::(error|warning|notice) title=UX /.test(line));
      expect(annotations.length).toBeGreaterThan(0);
      expect(c.out[0]).toMatch(/^::(error|warning|notice) title=UX /);
      c = capture();
      expect(await main(['findings', '--sessions', broken, '--out', out], c.io)).toBe(0);
      expect(c.out.join('\n')).not.toContain('::');
      c = capture();
      expect(await main(['findings', '--sessions', broken, '--out', out, '--annotations', '--json'], c.io)).toBe(2);
    });

    it('appends a Markdown summary of the findings with --summary', async () => {
      const broken = join(dir, 'broken-summary');
      let c = capture();
      expect(await main(['run', `${server.url}/disabled-button/`, '--task', 't', '--personas', 'novice,skimmer', '--out', broken], { ...c.io, deps: { llm: () => new ScriptedModel([giveUp, giveUp]) } })).toBe(1);
      const file = join(dir, 'summary', 'job.md');
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, 'earlier step\n');
      c = capture();
      expect(await main(['findings', '--sessions', broken, '--out', join(dir, 'summary-findings.json'), '--summary', file], c.io)).toBe(0);
      expect(c.out.join('\n')).toContain(`Summary appended to: ${file}`);
      const text = await readFile(file, 'utf8');
      expect(text.startsWith('earlier step\n## usertwin findings')).toBe(true);
      expect(text).toMatch(/\| (HIGH|MEDIUM|LOW) \| /);
      c = capture();
      expect(await main(['findings', '--sessions', broken, '--out', join(dir, 'summary-findings.json'), '--summary', file], c.io)).toBe(0);
      expect((await readFile(file, 'utf8')).match(/## usertwin findings/g)).toHaveLength(2);
    });

    it('leaves accepted findings out of the findings file and the --fail-on gate', async () => {
      const broken = join(dir, 'broken-ignore');
      let c = capture();
      expect(await main(['run', `${server.url}/disabled-button/`, '--task', 't', '--personas', 'novice,skimmer', '--out', broken], { ...c.io, deps: { llm: () => new ScriptedModel([giveUp, giveUp]) } })).toBe(1);
      const file = join(dir, 'all.json');
      c = capture();
      expect(await main(['findings', '--sessions', broken, '--out', file, '--fail-on', 'LOW'], c.io)).toBe(1);
      const all = (JSON.parse(await readFile(file, 'utf8')) as { findings: { id: string }[] }).findings;
      expect(all.length).toBeGreaterThan(0);

      const ignoreFile = join(dir, 'accepted.txt');
      await writeFile(ignoreFile, `${all.map((f) => `${f.id}  # accepted`).join('\n')}\nnot-a-finding\n`);
      const kept = join(dir, 'kept.json');
      c = capture();
      expect(await main(['findings', '--sessions', broken, '--out', kept, '--fail-on', 'LOW', '--ignore', ignoreFile], c.io)).toBe(0);
      const text = c.out.join('\n');
      expect(text).toContain(`Ignored ${String(all.length)} accepted finding(s)`);
      expect(text).toContain('1 ignore entry matches no finding: not-a-finding');
      expect((JSON.parse(await readFile(kept, 'utf8')) as { findings: unknown[] }).findings).toEqual([]);

      c = capture();
      expect(await main(['issues', '--repo', 'o/r', '--sessions', broken, '--dry-run', '--min-severity', 'LOW', '--ignore', ignoreFile], c.io)).toBe(0);
      expect(c.out.join('\n')).toContain(`Would file 0 issue(s) in o/r (0 findings; 0 already filed, 0 below the severity threshold, ${String(all.length)} ignored)`);

      c = capture();
      expect(await main(['findings', '--sessions', broken, '--out', kept, '--ignore', join(dir, 'missing.txt')], c.io)).toBe(2);
      expect(c.err.join('\n')).toContain('cannot read ignore file');
    });

    it('leaves accepted findings out of the regression diff', async () => {
      const clean = join(dir, 'clean-diff-ignore');
      const broken = join(dir, 'broken-diff-ignore');
      const done = { action: 'done', summary: 'checked out', think_aloud: 'looks fine' } as const;
      let c = capture();
      expect(await main(['run', `${server.url}/disabled-button/`, '--task', 't', '--personas', 'novice,skimmer', '--out', clean], { ...c.io, deps: { llm: () => new ScriptedModel([done, done]) } })).toBe(0);
      c = capture();
      expect(await main(['run', `${server.url}/disabled-button/`, '--task', 't', '--personas', 'novice,skimmer', '--out', broken], { ...c.io, deps: { llm: () => new ScriptedModel([giveUp, giveUp]) } })).toBe(1);
      const baselineFile = join(dir, 'diff-ignore-baseline.json');
      const currentFile = join(dir, 'diff-ignore-current.json');
      expect(await main(['findings', '--sessions', clean, '--out', baselineFile], capture().io)).toBe(0);
      expect(await main(['findings', '--sessions', broken, '--out', currentFile], capture().io)).toBe(0);
      const all = (JSON.parse(await readFile(currentFile, 'utf8')) as { findings: { id: string }[] }).findings;
      expect(all.length).toBeGreaterThan(0);

      // The completion drop is tolerated here so that only findings decide the exit code.
      const gone = join(dir, 'no-such-ignore-file');
      c = capture();
      expect(await main(['diff', baselineFile, currentFile, '--tolerance', '1', '--json', '--ignore', gone], c.io)).toBe(2);
      expect(c.err.join('\n')).toContain('cannot read ignore file');

      const ignoreFile = join(dir, 'diff-accepted.txt');
      await writeFile(ignoreFile, `${all.map((f) => `${f.id}  # accepted`).join('\n')}\nnot-a-finding\n`);
      c = capture();
      await main(['diff', baselineFile, currentFile, '--tolerance', '1', '--json'], c.io);
      const unfiltered = JSON.parse(c.out.join('\n')) as { added: unknown[]; ignored: number };
      expect(unfiltered.added).toHaveLength(all.length);
      expect(unfiltered.ignored).toBe(0);

      c = capture();
      expect(await main(['diff', baselineFile, currentFile, '--tolerance', '1', '--json', '--ignore', ignoreFile], c.io)).toBe(0);
      const filtered = JSON.parse(c.out.join('\n')) as { added: unknown[]; ignored: number; unmatchedIgnores: string[] };
      expect(filtered.added).toEqual([]);
      expect(filtered.ignored).toBe(all.length);
      expect(filtered.unmatchedIgnores).toEqual(['not-a-finding']);

      c = capture();
      expect(await main(['diff', baselineFile, currentFile, '--tolerance', '1', '--ignore', ignoreFile], c.io)).toBe(0);
      const text = c.out.join('\n');
      expect(text).toContain(`Ignored ${String(all.length)} accepted finding(s)`);
      expect(text).toContain('1 ignore entry matches no finding: not-a-finding');
    });

    it('exits 2 for a file that is not valid JSON or does not exist', async () => {
      const bad = join(dir, 'bad.json');
      await writeFile(bad, 'nope');
      let c = capture();
      expect(await main(['diff', bad, bad], c.io)).toBe(2);
      expect(c.err.join('\n')).toContain('is not valid JSON');
      c = capture();
      expect(await main(['diff', join(dir, 'missing.json'), bad], c.io)).toBe(2);
      expect(c.err.join('\n')).toContain('cannot read findings');
    });

    it('exits 2 for a file that is not a findings file', async () => {
      const bogus = join(dir, 'bogus.json');
      await writeFile(bogus, '{"hello":1}');
      const c = capture();
      expect(await main(['diff', bogus, bogus], c.io)).toBe(2);
      expect(c.err.join('\n')).toContain('not a version 1 findings file');
    });
  });
});
