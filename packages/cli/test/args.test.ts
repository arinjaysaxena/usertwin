import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ConfigError, getPersona } from '@usertwin/core';
import { parseCli } from '../src/index.js';

const run = (...rest: string[]) => parseCli(['run', ...rest]);

describe('parseCli', () => {
  it('treats no command and help flags as help', () => {
    for (const argv of [[], ['help'], ['--help'], ['-h']]) expect(parseCli(argv)).toEqual({ command: 'help' });
  });

  it('parses the personas command', () => {
    expect(parseCli(['personas'])).toEqual({ command: 'personas' });
  });

  it('parses a full run with every option', () => {
    const parsed = run('https://staging.example.com', '--task', ' Sign up ', '--personas', 'novice,low-vision', '--runs', '3', '--out', 'out', '--max-steps', '9', '--max-sessions', '4', '--max-tokens', '5000', '--dry-run', '--model', 'm', '--base-url', 'http://h/v1', '--browser', 'firefox', '--concurrency', '3', '--headed', '--json');
    expect(parsed.command).toBe('run');
    if (parsed.command !== 'run') return;
    expect(parsed.args).toMatchObject({
      url: 'https://staging.example.com',
      tasks: ['Sign up'],
      runs: 3,
      out: 'out',
      headed: true,
      browser: 'firefox',
      concurrency: 3,
      json: true,
      maxTokens: 5000,
      dryRun: true,
      overrides: { maxSteps: '9', maxSessions: '4', model: 'm', baseUrl: 'http://h/v1' },
    });
    expect(parsed.args.personas.map((p) => p.id)).toEqual(['novice', 'low-vision']);
  });

  it('defaults to one novice run into .usertwin/sessions', () => {
    const parsed = run('http://localhost:3000', '--task', 't');
    if (parsed.command !== 'run') throw new Error('expected run');
    expect(parsed.args.personas.map((p) => p.id)).toEqual(['novice']);
    expect(parsed.args).toMatchObject({ runs: 1, out: '.usertwin/sessions', headed: false, browser: undefined, concurrency: 1, json: false, overrides: {} });
  });

  it('takes --storage-state for run and compare', () => {
    expect(run('https://x.dev', '--task', 't', '--storage-state', 'auth.json')).toMatchObject({ args: { storageState: 'auth.json' } });
    expect(run('https://x.dev', '--task', 't')).toMatchObject({ args: { storageState: undefined } });
    expect(parseCli(['compare', 'https://a.dev', 'https://b.dev', '--task', 't', '--storage-state', 'auth.json'])).toMatchObject({ args: { storageState: 'auth.json' } });
  });

  it('rejects a --concurrency that is not a positive integer', () => {
    expect(() => run('https://x.dev', '--task', 't', '--concurrency', '0')).toThrow(/--concurrency/);
    expect(() => run('https://x.dev', '--task', 't', '--concurrency', 'many')).toThrow(/--concurrency/);
  });

  it('rejects an unknown --browser for run and replay', () => {
    expect(() => run('https://x.dev', '--task', 't', '--browser', 'safari')).toThrow(/browser must be one of/);
    expect(() => parseCli(['replay', 'a.json', '--browser', 'ie'])).toThrow(/browser must be one of/);
  });

  it('accepts --persona as a single-persona alias', () => {
    const parsed = run('http://x.test', '--task', 't', '--persona', 'skimmer');
    if (parsed.command !== 'run') throw new Error('expected run');
    expect(parsed.args.personas.map((p) => p.id)).toEqual(['skimmer']);
  });

  it.each([
    [['run'], /start URL/],
    [['run', 'ftp://x'], /start URL/],
    [['run', 'http://x.test'], /--task is required/],
    [['run', 'http://x.test', '--task', '  '], /--task is required/],
    [['run', 'http://x.test', '--task', 't', '--runs', '0'], /--runs must be a positive integer/],
    [['run', 'http://x.test', '--task', 't', '--runs', 'two'], /--runs must be a positive integer/],
    [['run', 'http://x.test', '--task', 't', '--personas', 'nobody'], /Unknown persona "nobody"/],
    [['run', 'http://x.test', '--task', 't', '--bogus'], /bogus/],
    [['deploy'], /Unknown command "deploy"/],
  ])('rejects %j with a message the user can act on', (argv, message) => {
    expect(() => parseCli(argv)).toThrow(ConfigError);
    expect(() => parseCli(argv)).toThrow(message);
  });

  describe('replay', () => {
    it('parses a session with defaults', () => {
      expect(parseCli(['replay', 'novice-1a2b3c'])).toEqual({
        command: 'replay',
        args: { session: 'novice-1a2b3c', sessions: '.usertwin/sessions', out: '.usertwin/replays', baseUrl: undefined, headed: false, browser: undefined, storageState: undefined, junit: undefined, summary: undefined, annotations: false, json: false },
      });
    });

    it('takes --annotations, but not with --json', () => {
      expect(parseCli(['replay', 'a.json', '--annotations'])).toMatchObject({ args: { annotations: true } });
      expect(() => parseCli(['replay', 'a.json', '--annotations', '--json'])).toThrow(/cannot be combined/);
    });
    it('takes --junit and --summary', () => {
      expect(parseCli(['replay', 'a.json', '--junit', 'r.xml', '--summary', 's.md'])).toMatchObject({ args: { junit: 'r.xml', summary: 's.md' } });
    });
    it('parses every option', () => {
      const parsed = parseCli(['replay', 'a.json', '--sessions', 's', '--url', 'https://pr-1.dev', '--out', 'o', '--headed', '--json']);
      expect(parsed).toMatchObject({ command: 'replay', args: { session: 'a.json', sessions: 's', baseUrl: 'https://pr-1.dev', out: 'o', headed: true, json: true } });
    });
    it('takes --storage-state', () => {
      expect(parseCli(['replay', 'a.json', '--storage-state', 'auth.json'])).toMatchObject({ args: { storageState: 'auth.json' } });
    });
    it('rejects a missing session, extra sessions and a bad url', () => {
      expect(() => parseCli(['replay'])).toThrow(ConfigError);
      expect(() => parseCli(['replay', 'a', 'b'])).toThrow(/one session/);
      expect(() => parseCli(['replay', 'a', '--url', 'ftp://x'])).toThrow(/--url/);
    });
  });

  describe('findings and diff', () => {
    it('parses findings with defaults and options', () => {
      expect(parseCli(['findings'])).toEqual({ command: 'findings', args: { sessions: '.usertwin/sessions', out: '.usertwin/findings.json', failOn: null, annotations: false, json: false } });
      expect(parseCli(['findings', '--annotations'])).toMatchObject({ args: { annotations: true } });
      expect(parseCli(['findings', '--summary', 's.md'])).toMatchObject({ args: { summary: 's.md' } });
      expect(() => parseCli(['findings', '--annotations', '--json'])).toThrow(/cannot be combined/);
      expect(parseCli(['findings', '--sessions', 's', '--out', 'o.json', '--json'])).toMatchObject({ args: { sessions: 's', out: 'o.json', json: true } });
      expect(() => parseCli(['findings', 'dir'])).toThrow(ConfigError);
      expect(parseCli(['findings', '--fail-on', 'high'])).toMatchObject({ args: { failOn: 'HIGH' } });
      expect(() => parseCli(['findings', '--fail-on', 'critical'])).toThrow(/--fail-on must be HIGH, MEDIUM or LOW/);
    });
    it('parses diff with a tolerance and validates it', () => {
      expect(parseCli(['diff', 'a.json', 'b.json'])).toEqual({ command: 'diff', args: { baseline: 'a.json', current: 'b.json', tolerance: 0, annotations: false, summary: undefined, json: false } });
      expect(parseCli(['diff', 'a.json', 'b.json', '--tolerance', '0.1', '--json'])).toMatchObject({ args: { tolerance: 0.1, json: true } });
      expect(parseCli(['diff', 'a.json', 'b.json', '--summary', 'out.md'])).toMatchObject({ args: { summary: 'out.md' } });
      expect(parseCli(['diff', 'a.json', 'b.json', '--annotations'])).toMatchObject({ args: { annotations: true } });
      expect(() => parseCli(['diff', 'a.json', 'b.json', '--annotations', '--json'])).toThrow(/cannot be combined/);
      expect(() => parseCli(['diff', 'a.json'])).toThrow(/exactly two files/);
      expect(() => parseCli(['diff', 'a', 'b', 'c'])).toThrow(/exactly two files/);
      expect(() => parseCli(['diff', 'a', 'b', '--tolerance', '2'])).toThrow(/--tolerance/);
    });
  });
});

describe('persona commands', () => {
  it('parses persona new with options', () => {
    expect(parseCli(['persona', 'new', ' a retired teacher ', '--id', 'teacher', '--out', 'p/t.json', '--model', 'm'])).toEqual({
      command: 'persona-new',
      args: { description: 'a retired teacher', id: 'teacher', out: 'p/t.json', json: false, overrides: { model: 'm' } },
    });
  });

  it('rejects missing descriptions, extra words and unknown subcommands', () => {
    expect(() => parseCli(['persona', 'new'])).toThrow(/needs a description/);
    expect(() => parseCli(['persona', 'new', 'a', 'b'])).toThrow(/in quotes/);
    expect(() => parseCli(['persona', 'list'])).toThrow(/Usage: usertwin persona/);
    expect(() => parseCli(['persona', 'check'])).toThrow(/at least one/);
  });

  it('loads --persona-file personas and uses them as the default panel', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'usertwin-args-'));
    try {
      const file = join(dir, 'p.json');
      await writeFile(file, JSON.stringify({ ...getPersona('novice'), id: 'grandma', name: 'Grandma' }));
      const base = ['run', 'http://x.test', '--task', 't', '--persona-file', file];
      const only = parseCli(base);
      expect(only.command === 'run' && only.args.personas.map((p) => p.id)).toEqual(['grandma']);
      const mixed = parseCli([...base, '--personas', 'skimmer,grandma']);
      expect(mixed.command === 'run' && mixed.args.personas.map((p) => p.id)).toEqual(['skimmer', 'grandma']);
      expect(() => parseCli(['run', 'http://x.test', '--task', 't', '--persona-file', join(dir, 'nope.json')])).toThrow(/Cannot read persona file/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe('journeys', () => {
  it('collects repeated --task flags in order', () => {
    const parsed = parseCli(['run', 'http://localhost:3000', '--task', ' first ', '--task', 'second', '--task', 'third']);
    if (parsed.command !== 'run') throw new Error('expected run');
    expect(parsed.args.tasks).toEqual(['first', 'second', 'third']);
  });

  it('rejects an empty task anywhere in the chain', () => {
    expect(() => parseCli(['run', 'http://localhost:3000', '--task', 'a', '--task', '  '])).toThrow(/--task is required and must not be empty/);
    expect(() => parseCli(['run', 'http://localhost:3000'])).toThrow(/--task is required/);
  });
});
