import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  SessionRecorder,
  TrajectoryError,
  captureStep,
  loadSessions,
  loadTrajectory,
  newSessionId,
  stateHash,
  trajectorySchema,
  type Action,
  type Observation,
} from '../src/index.js';

const PNG = Buffer.from('89504e470d0a1a0a', 'hex');

function observation(over: Partial<Observation> = {}): Observation {
  return {
    url: 'http://localhost:4000/signup?x=1#frag',
    title: 'Sign up',
    screenshot: PNG,
    marks: [
      {
        mark: 0,
        tag: 'button',
        role: 'button',
        name: 'Continue',
        state: { disabled: true },
        box: { x: 1, y: 2, w: 3, h: 4 },
        selector: '#go',
      },
    ],
    aria: '- button "Continue"',
    viewport: { width: 1280, height: 720 },
    scroll: { x: 0, y: 40, maxY: 900 },
    offscreen: 0,
    ...over,
  };
}

const click: Action = { action: 'click', mark: 0, think_aloud: 'Trying the button' };
const fixedNow = (): Date => new Date('2026-12-07T10:00:00.000Z');

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'usertwin-traj-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('stateHash', () => {
  it('ignores the URL fragment and mark geometry but notices state changes', () => {
    const a = stateHash(observation());
    expect(stateHash(observation({ url: 'http://localhost:4000/signup?x=1#other' }))).toBe(a);
    const moved = observation();
    moved.marks = moved.marks.map((m) => ({ ...m, box: { x: 9, y: 9, w: 9, h: 9 } }));
    expect(stateHash(moved)).toBe(a);
    const enabled = observation();
    enabled.marks = enabled.marks.map((m) => ({ ...m, state: {} }));
    expect(stateHash(enabled)).not.toBe(a);
    expect(stateHash(observation({ title: 'Other' }))).not.toBe(a);
  });
});

describe('captureStep', () => {
  it('copies the click point and omits it for non-interactions', () => {
    const base = { observation: observation(), action: click, startedAt: fixedNow(), durationMs: 12.6 };
    const hit = captureStep({ ...base, outcome: { ok: true, kind: 'interaction', detail: 'clicked', point: { x: 5, y: 6 } } });
    expect(hit.outcome).toEqual({ ok: true, detail: 'clicked', point: { x: 5, y: 6 } });
    expect(hit.durationMs).toBe(13);
    expect(hit.scrollY).toBe(40);
    const blind = captureStep({ ...base, outcome: { ok: true, kind: 'interaction', detail: 'pressed', focusVisible: false } });
    expect(blind.outcome).toEqual({ ok: true, detail: 'pressed', noFocusIndicator: true });
    const seen = captureStep({ ...base, outcome: { ok: true, kind: 'interaction', detail: 'pressed', focusVisible: true } });
    expect(seen.outcome).toEqual({ ok: true, detail: 'pressed' });
    const bad = captureStep({ ...base, outcome: { ok: false, kind: 'invalid', detail: 'stale mark' } });
    expect(bad.outcome).toEqual({ ok: false, detail: 'stale mark' });
    expect(bad.effect).toBeUndefined();
  });
});

describe('SessionRecorder', () => {
  async function recorder(id = 'novice-abc123'): Promise<SessionRecorder> {
    return SessionRecorder.start(dir, { task: 'Sign up', startUrl: 'http://localhost:4000/', persona: 'novice', id, now: fixedNow });
  }

  it('records whether the persona used a touch screen, and says nothing when it was not told', async () => {
    const tapped = await SessionRecorder.start(dir, { task: 't', startUrl: 'http://localhost:4000/', persona: 'phone', id: 'phone-1', touch: true, now: fixedNow });
    expect((await loadTrajectory(join(dir, `${tapped.id}.json`))).touch).toBe(true);
    const clicked = await SessionRecorder.start(dir, { task: 't', startUrl: 'http://localhost:4000/', persona: 'novice', id: 'novice-1', touch: false, now: fixedNow });
    expect((await loadTrajectory(join(dir, `${clicked.id}.json`))).touch).toBe(false);
    const unknown = await recorder('novice-2');
    expect('touch' in (await loadTrajectory(join(dir, `${unknown.id}.json`)))).toBe(false);
  });

  it('writes a loadable trajectory after every step with screenshots beside it', async () => {
    const r = await recorder();
    expect(trajectorySchema.parse(JSON.parse(await readFile(join(dir, 'novice-abc123.json'), 'utf8'))).steps).toHaveLength(0);

    const step = captureStep({
      observation: observation(),
      action: click,
      outcome: { ok: true, kind: 'interaction', detail: 'clicked', point: { x: 1, y: 1 } },
      startedAt: fixedNow(),
      durationMs: 50,
    });
    const saved = await r.recordStep(step);
    expect(saved.screenshot).toBe('novice-abc123/step-000.png');
    expect(await readFile(join(dir, saved.screenshot))).toEqual(PNG);

    const midRun = await loadTrajectory(join(dir, 'novice-abc123.json'));
    expect(midRun.status).toBe('running');
    expect(midRun.steps).toHaveLength(1);

    await r.finish('gave_up', 'could not find the invite button');
    await r.finish('done', 'ignored second finish');
    const final = await loadTrajectory(join(dir, 'novice-abc123.json'));
    expect(final.status).toBe('gave_up');
    expect(final.endReason).toBe('could not find the invite button');
    expect(final.finishedAt).toBe('2026-12-07T10:00:00.000Z');
  });

  it('numbers steps sequentially and leaves no temp files behind', async () => {
    const r = await recorder();
    const input = captureStep({
      observation: observation(),
      action: click,
      outcome: { ok: true, kind: 'interaction', detail: 'x' },
      startedAt: fixedNow(),
      durationMs: 1,
    });
    await r.recordStep(input);
    const second = await r.recordStep(input);
    expect(second.index).toBe(1);
    expect(second.screenshot).toMatch(/step-001\.png$/);
    await expect(stat(join(dir, 'novice-abc123', 'step-001.png'))).resolves.toBeDefined();
    const { readdir } = await import('node:fs/promises');
    expect((await readdir(dir)).filter((n) => n.endsWith('.tmp'))).toEqual([]);
  });

  it('refuses ids that could escape the sessions directory', async () => {
    await expect(recorder('../evil')).rejects.toThrow(/invalid session id/);
  });
});

describe('loading', () => {
  it('reports unreadable, non-JSON and wrong-shape files distinctly', async () => {
    await expect(loadTrajectory(join(dir, 'missing.json'))).rejects.toThrow(TrajectoryError);
    await writeFile(join(dir, 'bad.json'), '{nope');
    await expect(loadTrajectory(join(dir, 'bad.json'))).rejects.toThrow(/not valid JSON/);
    await writeFile(join(dir, 'shape.json'), JSON.stringify({ version: 2 }));
    await expect(loadTrajectory(join(dir, 'shape.json'))).rejects.toThrow(/not a version 1 trajectory/);
  });

  it('loads a directory oldest first and treats a missing directory as empty', async () => {
    let n = 0;
    const times = ['2026-12-07T10:00:02.000Z', '2026-12-07T10:00:01.000Z'];
    for (const id of ['b-1', 'a-1']) {
      await SessionRecorder.start(dir, {
        task: 't',
        startUrl: 'http://x/',
        persona: 'novice',
        id,
        now: () => new Date(times[n++ % 2] ?? times[0] ?? ''),
      });
    }
    expect((await loadSessions(dir)).map((s) => s.id)).toEqual(['a-1', 'b-1']);
    expect(await loadSessions(join(dir, 'nope'))).toEqual([]);
  });

  it('generates readable, filesystem-safe ids', () => {
    expect(newSessionId('Low Vision!', () => 'ff00aa')).toBe('Low-Vision-ff00aa');
    expect(newSessionId('???', () => '1')).toBe('session-1');
  });
});
