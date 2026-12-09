import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { Trajectory } from '@usertwin/core/schema';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../src/App.js';
import { clickPoints, comparePersonas, cursorPath, inViewport, stepPoint } from '../src/geometry.js';
import { parseReportData } from '../src/data.js';
import { SessionDetail } from '../src/SessionDetail.js';
import { session } from './fixtures.js';

afterEach(cleanup);

type Step = Trajectory['steps'][number];

const none = { kind: 'none' as const, evidence: { urlBefore: '', urlAfter: '', navigations: 0, mutations: 0, inputEvents: 0, requests: 0, hashDistance: 0, scrollBefore: 0, scrollAfter: 0, newMessages: [] }, messages: [] };

function click(index: number, at: { x: number; y: number }, over: Partial<Step> = {}): Step {
  return {
    index,
    url: 'http://localhost/checkout',
    title: 'Checkout',
    screenshot: `s/step-${String(index)}.png`,
    viewport: { width: 1000, height: 600 },
    scrollY: 0,
    marks: [{ mark: 1, tag: 'button', role: 'button', name: 'Pay', state: {}, box: { x: 0, y: 0, w: 10, h: 10 }, selector: '#pay' }],
    action: { action: 'click', mark: 1, think_aloud: 'Why does Pay do nothing?' },
    outcome: { ok: true, detail: 'clicked', point: at },
    effect: none,
    stateHash: 'h',
    startedAt: '2026-12-01T10:00:00.000Z',
    durationMs: 500,
    ...over,
  };
}

const stuck = (id: string, persona: string): Trajectory =>
  session(id, {
    persona,
    status: 'gave_up',
    endReason: 'Pay does nothing',
    steps: [click(0, { x: 100, y: 200 }), click(1, { x: 110, y: 210 }, { scrollY: 100 }), click(2, { x: 120, y: 220 }, { action: { action: 'back', think_aloud: 'hmm' }, outcome: { ok: true, detail: 'back' } })],
  });

describe('geometry', () => {
  it('uses document coordinates and skips actions without a pointer', () => {
    const [a, b, c] = stuck('s1', 'novice').steps as [Step, Step, Step];
    expect(stepPoint(a)).toEqual({ x: 100, y: 200 });
    expect(stepPoint(b)).toEqual({ x: 110, y: 310 });
    expect(stepPoint(c)).toBeUndefined();
    expect(cursorPath(stuck('s1', 'novice'), 1).map((p) => p.step)).toEqual([0, 1]);
    expect(cursorPath(stuck('s1', 'novice'), 0)).toHaveLength(1);
  });

  it('pools clicks per page pattern across sessions and clips to the viewport', () => {
    const sessions = [stuck('s1', 'novice'), stuck('s2', 'expert')];
    const pts = clickPoints(sessions, '/checkout');
    expect(pts).toHaveLength(4);
    expect(pts.every((p) => p.dead)).toBe(true);
    expect(clickPoints(sessions, '/other')).toEqual([]);
    expect(inViewport(pts, { width: 1000, height: 600 }, 0)).toHaveLength(4);
    expect(inViewport(pts, { width: 1000, height: 100 }, 0)).toHaveLength(0);
  });

  it('compares personas', () => {
    const ok = session('ok', { persona: 'expert', steps: [click(0, { x: 1, y: 1 }, { effect: { ...none, kind: 'navigation' } })] });
    const rows = comparePersonas([stuck('s1', 'novice'), ok], (s) => s.steps.length);
    expect(rows.map((r) => r.persona)).toEqual(['expert', 'novice']);
    expect(rows[0]).toMatchObject({ sessions: 1, completed: 1, deadClicks: 0, averageSteps: 1 });
    expect(rows[1]).toMatchObject({ sessions: 1, completed: 0, deadClicks: 2, signals: 3, averageSeconds: 1.5 });
  });
});

describe('SessionDetail overlays', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('draws the cursor path up to the current step and plays through the session', () => {
    const { container } = render(<SessionDetail session={stuck('s1', 'novice')} />);
    expect(container.querySelector('[data-testid="cursor-path"]')).toBeNull();
    expect(screen.getByTestId('cursor').getAttribute('style')).toContain('translate(100px, 200px)');
    fireEvent.click(screen.getByRole('button', { name: 'Play session' }));
    act(() => {
      vi.advanceTimersByTime(900);
    });
    expect(screen.getByTestId('cursor-path').getAttribute('points')).toBe('100,100 110,210');
    // drawn relative to this step's screenshot, which is scrolled down by 100px
    expect(screen.getByTestId('cursor').getAttribute('style')).toContain('translate(110px, 210px)');
    act(() => {
      vi.advanceTimersByTime(900);
    });
    expect(screen.getByRole('button', { name: 'Play session' })).toBeTruthy();
    expect(screen.getByLabelText('Think-aloud').textContent).toBe('hmm');
  });

  it('toggles the path and shows the heatmap with dead clicks in red', () => {
    render(<SessionDetail session={stuck('s1', 'novice')} allSessions={[stuck('s1', 'novice'), stuck('s2', 'expert')]} />);
    expect(screen.queryByTestId('heatmap')).toBeNull();
    fireEvent.click(screen.getByLabelText(/Click heatmap/));
    const dots = screen.getByTestId('heatmap').querySelectorAll('circle[data-dead="true"]');
    expect(dots).toHaveLength(4);
    fireEvent.click(screen.getByLabelText('Cursor path'));
    expect(screen.queryByTestId('cursor')).toBeNull();
  });
});

describe('App insights', () => {
  it('lists findings, compares personas and jumps to the evidence step', () => {
    const data = parseReportData([stuck('s1', 'novice'), stuck('s2', 'expert')]);
    render(<App data={data} />);
    const findings = within(screen.getByRole('region', { name: 'Findings' }));
    expect(findings.getAllByText(/Pay/).length).toBeGreaterThan(0);
    expect(findings.getAllByText(/HIGH|MEDIUM|LOW/).length).toBeGreaterThan(0);
    expect(findings.getAllByText(/Why does Pay do nothing/).length).toBeGreaterThan(0);
    expect(screen.getByRole('table')).toBeTruthy();
    const evidence = findings.getAllByRole('button', { name: /^s2 step 2$/ })[0];
    if (evidence === undefined) throw new Error('no evidence button for s2 step 2');
    fireEvent.click(evidence);
    const region = screen.getByRole('region', { name: 'Session s2' });
    expect(within(region).getByLabelText('Step 2')).toBeTruthy();
  });

  it('shows a message when no friction was found and hides the comparison for one persona', () => {
    const calm = session('calm', { steps: [click(0, { x: 1, y: 1 }, { effect: { ...none, kind: 'navigation' } })] });
    render(<App data={parseReportData([calm])} />);
    expect(screen.getAllByRole('status').some((e) => e.textContent === 'No friction findings.')).toBe(true);
    expect(screen.queryByRole('region', { name: 'Persona comparison' })).toBeNull();
  });
});
