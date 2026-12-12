import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ConfigError } from '@usertwin/core';
import { applyIgnoreList, loadIgnoreList, parseIgnoreList } from '../src/index.js';

describe('parseIgnoreList', () => {
  it('reads one id per line, skipping blanks and comments, and keeps the reason', () => {
    const list = parseIgnoreList('# accepted findings\n\nabc123  # legacy form, replaced in Q1\r\ndef456\n   # indented comment\n', '/x/.usertwinignore');
    expect([...list.entries]).toEqual([
      ['abc123', 'legacy form, replaced in Q1'],
      ['def456', ''],
    ]);
  });

  it('rejects a line that holds more than one id, with its line number', () => {
    expect(() => parseIgnoreList('abc\nabc def\n', 'f')).toThrow('f:2: expected one finding id per line');
  });
});

describe('applyIgnoreList', () => {
  const findings = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];

  it('keeps everything when there is no list', () => {
    expect(applyIgnoreList(findings, null)).toEqual({ kept: findings, ignored: [], unmatched: [] });
  });

  it('splits accepted findings from the rest and reports entries that match nothing', () => {
    const list = parseIgnoreList('b\nzzz\n', 'f');
    expect(applyIgnoreList(findings, list)).toEqual({ kept: [{ id: 'a' }, { id: 'c' }], ignored: [{ id: 'b' }], unmatched: ['zzz'] });
  });
});

describe('loadIgnoreList', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'usertwin-ignore-'));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('returns null when the default file does not exist', async () => {
    expect(await loadIgnoreList(undefined, dir)).toBeNull();
  });

  it('uses .usertwinignore from the working directory by default', async () => {
    await writeFile(join(dir, '.usertwinignore'), 'abc\n');
    const list = await loadIgnoreList(undefined, dir);
    expect([...(list?.entries.keys() ?? [])]).toEqual(['abc']);
  });

  it('fails when an explicitly named file is missing', async () => {
    await expect(loadIgnoreList('nope.txt', dir)).rejects.toThrow(ConfigError);
  });
});
