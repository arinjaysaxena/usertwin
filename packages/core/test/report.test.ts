import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { embedReport, REPORT_DATA_MARKER, type Trajectory } from '../src/index.js';

const session = (task: string): Trajectory => ({
  version: 1,
  id: 's1',
  task,
  startUrl: 'http://localhost/',
  persona: 'novice',
  startedAt: '2026-12-01T10:00:00.000Z',
  status: 'done',
  steps: [],
});

const template = `<html><head>${REPORT_DATA_MARKER}</head><body></body></html>`;

function dataOf(html: string): { sessions: Trajectory[]; assets: Record<string, string> } {
  const body = /<script>([\s\S]*?)<\/script>/.exec(html)?.[1] ?? '';
  const win: { __USERTWIN_DATA__?: Trajectory[]; __USERTWIN_ASSETS__?: Record<string, string> } = {};
  runInNewContext(body, { window: win });
  return { sessions: win.__USERTWIN_DATA__ ?? [], assets: win.__USERTWIN_ASSETS__ ?? {} };
}

describe('embedReport', () => {
  it('embeds sessions and assets so they round-trip exactly', () => {
    const html = embedReport(template, [session('Sign up')], { 's1/a.png': 'data:image/png;base64,AAAA' });
    expect(html).not.toContain(REPORT_DATA_MARKER);
    expect(dataOf(html)).toEqual({ sessions: [session('Sign up')], assets: { 's1/a.png': 'data:image/png;base64,AAAA' } });
  });

  it('cannot be broken out of by hostile text', () => {
    const task = '</script><script>alert(1)</script><!-- $& $1 \u2028';
    const html = embedReport(template, [session(task)]);
    expect(html.match(/<\/script>/g)).toHaveLength(1);
    expect(html).not.toContain('<!--');
    expect(dataOf(html).sessions[0]?.task).toBe(task);
  });

  it('refuses a template without the marker', () => {
    expect(() => embedReport('<html></html>', [])).toThrow(/marker/);
  });
});
