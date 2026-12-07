import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { App } from '../src/App.js';
import { parseReportData } from '../src/data.js';
import { session } from './fixtures.js';

afterEach(cleanup);

describe('App', () => {
  it('lists sessions with completion counts and selects on click', () => {
    const data = parseReportData([session('s1'), session('s2', { status: 'gave_up', persona: 'low-vision' })]);
    render(<App data={data} />);
    expect(screen.getByText('2 sessions · 1 completed · 1 did not')).toBeTruthy();
    const second = screen.getByRole('button', { name: /s2 · low-vision · gave up/ });
    expect(screen.getByRole('button', { name: /s1/ }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(second);
    expect(second.getAttribute('aria-pressed')).toBe('true');
  });

  it('says so when there is nothing to show and surfaces unreadable files', () => {
    render(<App data={parseReportData([{ nope: true }])} />);
    expect(screen.getByRole('status').textContent).toBe('No sessions recorded.');
    expect(screen.getByRole('alert').textContent).toContain('1 session file(s) could not be read');
  });
});
