import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { Trajectory } from '@usertwin/core/schema';
import { afterEach, describe, expect, it } from 'vitest';
import { App } from '../src/App.js';
import { describeAction, parseReportData, screenshotSrc } from '../src/data.js';
import { SessionDetail } from '../src/SessionDetail.js';
import { session } from './fixtures.js';

afterEach(cleanup);

type Step = Trajectory['steps'][number];

function step(index: number, over: Partial<Step> = {}): Step {
  return {
    index,
    url: 'http://localhost/checkout',
    title: 'Checkout',
    screenshot: `s1/step-00${String(index)}.png`,
    viewport: { width: 1280, height: 800 },
    scrollY: 0,
    marks: [{ mark: 3, tag: 'button', role: 'button', name: 'Continue', state: { disabled: true }, box: { x: 0, y: 0, w: 10, h: 10 }, selector: '#continue' }],
    action: { action: 'click', mark: 3, think_aloud: 'Why does nothing happen?' },
    outcome: { ok: true, detail: 'clicked' },
    effect: { kind: 'none', evidence: { urlBefore: '', urlAfter: '', navigations: 0, mutations: 0, inputEvents: 0, requests: 0, hashDistance: 0, scrollBefore: 0, scrollAfter: 0, newMessages: [] }, messages: [] },
    stateHash: 'h',
    startedAt: '2026-12-01T10:00:00.000Z',
    durationMs: 10,
    ...over,
  };
}

const two = (): Trajectory =>
  session('s1', {
    status: 'gave_up',
    endReason: 'button does nothing',
    steps: [step(0), step(1, { action: { action: 'give_up', reason: 'stuck', think_aloud: 'I give up.' }, effect: undefined })],
  });

describe('SessionDetail', () => {
  it('shows the first step with screenshot, think-aloud, result and marked elements', () => {
    render(<SessionDetail session={two()} />);
    expect(screen.getByRole('img').getAttribute('src')).toBe('sessions/s1/step-000.png');
    expect(screen.getByLabelText('Think-aloud').textContent).toBe('Why does nothing happen?');
    expect(screen.getByText('click "Continue"', { selector: 'dd' })).toBeTruthy();
    expect(screen.getByText('1 marked elements')).toBeTruthy();
    expect(screen.getByText(/\[3\] button “Continue” \(disabled\)/)).toBeTruthy();
  });

  it('moves between steps from the timeline and flags dead clicks', () => {
    render(<SessionDetail session={two()} />);
    const timeline = within(screen.getByRole('list', { name: 'Steps' }));
    expect(timeline.getByRole('button', { name: /1\. click "Continue"/ }).className).toContain('dead');
    fireEvent.click(timeline.getByRole('button', { name: /2\. give up: stuck/ }));
    expect(screen.getByLabelText('Think-aloud').textContent).toBe('I give up.');
    expect(screen.getByRole('img').getAttribute('src')).toBe('sessions/s1/step-001.png');
  });

  it('prefers inlined screenshots and says so when a session has no steps', () => {
    const { rerender } = render(<SessionDetail session={two()} assets={{ 's1/step-000.png': 'data:image/png;base64,AAAA' }} />);
    expect(screen.getByRole('img').getAttribute('src')).toBe('data:image/png;base64,AAAA');
    rerender(<SessionDetail session={session('empty')} />);
    expect(screen.getByRole('status').textContent).toBe('This session recorded no steps.');
  });

  it('follows the selection in the app', () => {
    render(<App data={parseReportData([two(), session('s2', { task: 'Other task' })])} />);
    expect(screen.getByRole('heading', { name: 'Sign up' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /s2/ }));
    expect(screen.getByRole('heading', { name: 'Other task' })).toBeTruthy();
  });
});

describe('helpers', () => {
  it('encodes screenshot paths and describes every action type', () => {
    expect(screenshotSrc('a b/step 1.png')).toBe('sessions/a%20b/step%201.png');
    const s = step(0);
    expect(describeAction({ ...s, action: { action: 'type', mark: 3, text: 'hi', think_aloud: 'x' } })).toBe('type "hi" into "Continue"');
    expect(describeAction({ ...s, action: { action: 'click', mark: 9, think_aloud: 'x' } })).toBe('click "mark 9"');
    expect(describeAction({ ...s, action: { action: 'scroll', direction: 'down', amount: 400, think_aloud: 'x' } })).toBe('scroll down 400px');
    expect(describeAction({ ...s, action: { action: 'back', think_aloud: 'x' } })).toBe('go back');
  });
});
