import { describe, expect, it } from 'vitest';
import { loadEmbeddedData, parseReportData, summarize } from '../src/data.js';
import { session } from './fixtures.js';

describe('parseReportData', () => {
  it('keeps valid sessions and reports the invalid ones', () => {
    const data = parseReportData([session('a'), { id: 'bad' }, session('b')]);
    expect(data.sessions.map((s) => s.id)).toEqual(['a', 'b']);
    expect(data.rejected).toHaveLength(1);
    expect(data.rejected[0]?.index).toBe(1);
    expect(data.rejected[0]?.reason).toContain('version');
  });

  it('rejects data that is not a list', () => {
    expect(() => parseReportData({})).toThrow(/array of sessions/);
  });
});

describe('summarize', () => {
  it('uses the session clock when finished and step time otherwise', () => {
    expect(summarize(session('a'))).toMatchObject({ completed: true, steps: 0, durationMs: 4000 });
    const open = { ...session('b'), status: 'gave_up' as const };
    delete (open as { finishedAt?: string }).finishedAt;
    expect(summarize(open)).toMatchObject({ completed: false, durationMs: 0 });
  });
});

describe('loadEmbeddedData', () => {
  it('reads the injected global and tolerates its absence', () => {
    expect(loadEmbeddedData({ __USERTWIN_DATA__: [session('a')] } as unknown as Window).sessions).toHaveLength(1);
    expect(loadEmbeddedData({} as Window).sessions).toEqual([]);
  });
});
