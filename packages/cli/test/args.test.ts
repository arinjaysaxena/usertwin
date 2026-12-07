import { describe, expect, it } from 'vitest';
import { ConfigError } from '@usertwin/core';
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
    const parsed = run('https://staging.example.com', '--task', ' Sign up ', '--personas', 'novice,low-vision', '--runs', '3', '--out', 'out', '--max-steps', '9', '--max-sessions', '4', '--model', 'm', '--base-url', 'http://h/v1', '--headed', '--json');
    expect(parsed.command).toBe('run');
    if (parsed.command !== 'run') return;
    expect(parsed.args).toMatchObject({
      url: 'https://staging.example.com',
      task: 'Sign up',
      runs: 3,
      out: 'out',
      headed: true,
      json: true,
      overrides: { maxSteps: '9', maxSessions: '4', model: 'm', baseUrl: 'http://h/v1' },
    });
    expect(parsed.args.personas.map((p) => p.id)).toEqual(['novice', 'low-vision']);
  });

  it('defaults to one novice run into .usertwin/sessions', () => {
    const parsed = run('http://localhost:3000', '--task', 't');
    if (parsed.command !== 'run') throw new Error('expected run');
    expect(parsed.args.personas.map((p) => p.id)).toEqual(['novice']);
    expect(parsed.args).toMatchObject({ runs: 1, out: '.usertwin/sessions', headed: false, json: false, overrides: {} });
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
});
