import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Browser } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  SessionRecorder,
  buildFindingsReport,
  diffFindings,
  formatDiff,
  getPersona,
  launchChromium,
  openPersonaSession,
  runSession,
  serveStatic,
  type Action,
  type ChatMessage,
  type DiffableFinding,
  type FindingsReport,
  type Llm,
  type Trajectory,
} from '../src/index.js';

const finding = (id: string, severity: DiffableFinding['severity'], name = id, extra: Partial<DiffableFinding> = {}): DiffableFinding => ({
  id,
  title: `button "${name}" on /x: clicks did nothing`,
  severity,
  score: severity === 'HIGH' ? 4 : severity === 'MEDIUM' ? 2 : 0.5,
  fingerprint: { role: 'button', name, selector: `#${id}`, urlPattern: '/x' },
  signalKinds: ['dead_click'],
  sessionsAffected: 1,
  sessionsTotal: 2,
  sessionsFailed: 1,
  personas: ['novice'],
  ...extra,
});

const report = (findings: DiffableFinding[], completed = 2, total = 2): FindingsReport => ({ version: 1, sessions: { total, completed }, findings });

describe('diffFindings', () => {
  it('reports new, resolved, worse, improved and unchanged findings', () => {
    const baseline = report([finding('a', 'HIGH'), finding('b', 'LOW'), finding('c', 'MEDIUM'), finding('d', 'MEDIUM')]);
    const current = report([finding('a', 'HIGH'), finding('b', 'MEDIUM'), finding('c', 'LOW'), finding('e', 'MEDIUM')]);
    const diff = diffFindings(baseline, current);
    expect(diff.added.map((f) => f.id)).toEqual(['e']);
    expect(diff.resolved.map((f) => f.id)).toEqual(['d']);
    expect(diff.worse.map((c) => c.after.id)).toEqual(['b']);
    expect(diff.improved.map((c) => c.after.id)).toEqual(['c']);
    expect(diff.unchanged.map((c) => c.after.id)).toEqual(['a']);
    expect(diff.regression).toBe(false);
  });

  it('flags a new HIGH finding as a regression', () => {
    const diff = diffFindings(report([]), report([finding('a', 'HIGH')]));
    expect(diff.newHigh.map((f) => f.id)).toEqual(['a']);
    expect(diff.regression).toBe(true);
  });

  it('flags a finding that escalates to HIGH, but not a new MEDIUM one', () => {
    const escalated = diffFindings(report([finding('a', 'MEDIUM')]), report([finding('a', 'HIGH')]));
    expect(escalated.regression).toBe(true);
    expect(escalated.newHigh).toHaveLength(1);
    expect(diffFindings(report([]), report([finding('a', 'MEDIUM')])).regression).toBe(false);
  });

  it('pairs a finding whose id changed through its fingerprint', () => {
    const before = finding('old', 'HIGH', 'Continue', { fingerprint: { role: 'button', name: 'continue', selector: '#renamed-away', urlPattern: '/x' } });
    const after = finding('new', 'HIGH', 'Continue', { fingerprint: { role: 'button', name: 'continue', selector: '#other', urlPattern: '/x' } });
    const diff = diffFindings(report([before]), report([after]));
    expect(diff.added).toEqual([]);
    expect(diff.resolved).toEqual([]);
    expect(diff.unchanged).toHaveLength(1);
  });

  it('does not pair one baseline finding with two current findings', () => {
    const diff = diffFindings(report([finding('a', 'HIGH')]), report([finding('a', 'HIGH'), finding('a2', 'HIGH', 'a', { fingerprint: { role: 'button', name: 'a', selector: '#a', urlPattern: '/x' } })]));
    expect(diff.unchanged).toHaveLength(1);
    expect(diff.added.map((f) => f.id)).toEqual(['a2']);
  });

  it('treats a lower completion rate as a regression, within an optional tolerance', () => {
    const baseline = report([], 4, 4);
    const current = report([], 3, 4);
    const diff = diffFindings(baseline, current);
    expect(diff.completion).toEqual({ baseline: 1, current: 0.75, delta: -0.25 });
    expect(diff.regression).toBe(true);
    expect(diffFindings(baseline, current, { completionTolerance: 0.3 }).regression).toBe(false);
    expect(diffFindings(report([], 3, 4), report([], 4, 4)).regression).toBe(false);
  });

  it('formats a readable summary', () => {
    const text = formatDiff(diffFindings(report([finding('b', 'LOW')], 2, 2), report([finding('a', 'HIGH')], 1, 2))).join('\n');
    expect(text).toContain('Completion 100% -> 50% (-50 pts)');
    expect(text).toContain('New findings (1)');
    expect(text).toContain('Resolved (1)');
    expect(text).toContain('Regression: 1 new HIGH finding(s)');
    expect(formatDiff(diffFindings(report([]), report([]))).at(-1)).toBe('No regression');
  });
});

/** The acceptance case: the same checkout, with and without its fixture flaw, played by a scripted model. */
describe('introducing a fixture flaw', () => {
  const APPS = fileURLToPath(new URL('../../../test/apps/', import.meta.url));
  let browser: Browser;
  beforeAll(async () => {
    browser = await launchChromium();
  });
  afterAll(async () => {
    await browser.close();
  });

  const say = (a: Record<string, unknown>): Action => ({ think_aloud: 'Trying the obvious thing.', ...a }) as Action;

  function clicker(): Llm {
    let turn = 0;
    return {
      chat(messages: ChatMessage[]): Promise<string> {
        const user = messages[1]?.content;
        const text = Array.isArray(user) ? user.map((p) => (p.type === 'text' ? p.text : '')).join('') : String(user);
        const c = new Map<string, number>();
        for (const m of text.matchAll(/^\[(\d+)\] \w+ "([^"]*)"/gm)) c.set(m[2] ?? '', Number(m[1]));
        const mark = c.get('Continue');
        const next = text.includes('Order placed') ? say({ action: 'done', summary: 'Order placed' }) : mark === undefined ? say({ action: 'give_up', reason: 'no button' }) : turn < 3 ? say({ action: 'click', mark }) : say({ action: 'give_up', reason: 'Continue does nothing' });
        turn++;
        return Promise.resolve(JSON.stringify(next));
      },
    };
  }

  async function sessionsFor(root: string): Promise<Trajectory[]> {
    const server = await serveStatic(root);
    const dir = await mkdtemp(join(tmpdir(), 'usertwin-diff-'));
    try {
      const out: Trajectory[] = [];
      for (const id of ['novice', 'skimmer']) {
        const persona = getPersona(id);
        const env = await openPersonaSession(browser, persona);
        try {
          const startUrl = `${server.url}/disabled-button/`;
          const recorder = await SessionRecorder.start(dir, { task: 'Complete the checkout', startUrl, persona: id, id: `${id}-s` });
          out.push((await runSession({ page: env.page, llm: clicker(), persona, task: 'Complete the checkout', startUrl, recorder, maxSteps: 8, now: () => new Date('2026-12-01T09:00:00Z') })).trajectory);
        } finally {
          await env.close();
        }
      }
      return out;
    } finally {
      await server.close();
      await rm(dir, { recursive: true, force: true });
    }
  }

  it('reports the new HIGH finding and the lower completion rate', async () => {
    const fixedRoot = await mkdtemp(join(tmpdir(), 'usertwin-fixed-'));
    try {
      await cp(join(APPS, 'disabled-button'), join(fixedRoot, 'disabled-button'), { recursive: true });
      const file = join(fixedRoot, 'disabled-button', 'index.html');
      await writeFile(file, (await readFile(file, 'utf8')).replace('data-flaw="disabled-continue" disabled>', 'data-flaw="disabled-continue">'));
      const baseline = buildFindingsReport(await sessionsFor(fixedRoot));
      const current = buildFindingsReport(await sessionsFor(APPS));

      expect(baseline.sessions).toEqual({ total: 2, completed: 2 });
      expect(baseline.findings.filter((f) => f.severity === 'HIGH')).toEqual([]);
      expect(current.sessions).toEqual({ total: 2, completed: 0 });

      const diff = diffFindings(baseline, current);
      expect(diff.regression).toBe(true);
      expect(diff.newHigh.length).toBeGreaterThan(0);
      expect(diff.newHigh.some((f) => f.fingerprint.role === 'button' && f.fingerprint.name === 'continue')).toBe(true);
      expect(diff.completion).toEqual({ baseline: 1, current: 0, delta: -1 });
      // And the other way round, the flaw counts as resolved.
      const reverse = diffFindings(current, baseline);
      expect(reverse.regression).toBe(false);
      expect(reverse.resolved.some((f) => f.severity === 'HIGH')).toBe(true);
    } finally {
      await rm(fixedRoot, { recursive: true, force: true });
    }
  }, 60_000);
});
