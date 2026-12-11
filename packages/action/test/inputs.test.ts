import { describe, expect, it } from 'vitest';
import { ConfigError } from '@usertwin/core';
import { readInputs } from '../src/inputs.js';

const base = { INPUT_URL: 'https://preview.example.com', INPUT_TASK: 'Sign up' };

describe('readInputs', () => {
  it('reads the optional storage-state file', () => {
    expect(readInputs(base).storageState).toBeUndefined();
    expect(readInputs({ ...base, 'INPUT_STORAGE-STATE': ' auth/state.json ' }).storageState).toBe('auth/state.json');
  });

  it('applies defaults', () => {
    const inputs = readInputs(base);
    expect(inputs.personas.map((p) => p.id)).toEqual(['novice']);
    expect(inputs).toMatchObject({ runs: 1, maxSteps: 25, browser: undefined, concurrency: 1, failOnNewHigh: true, baseline: '.usertwin/baseline.json' });
  });

  it('reads and validates the browser input', () => {
    expect(readInputs({ ...base, INPUT_BROWSER: 'WebKit' }).browser).toBe('webkit');
    expect(() => readInputs({ ...base, INPUT_BROWSER: 'safari' })).toThrow(ConfigError);
  });

  it('turns each line of the task input into a journey task', () => {
    expect(readInputs(base).tasks).toEqual(['Sign up']);
    const chain = readInputs({ ...base, INPUT_TASK: ' Sign up \r\n\n Invite a teammate\n' });
    expect(chain.tasks).toEqual(['Sign up', 'Invite a teammate']);
  });

  it('reads every input, trimming whitespace', () => {
    const inputs = readInputs({
      ...base,
      INPUT_PERSONAS: ' novice , low-vision ',
      INPUT_RUNS: '3',
      'INPUT_FAIL-ON-NEW-HIGH': 'false',
      'INPUT_MAX-STEPS': '10',
      INPUT_CONCURRENCY: '4',
      INPUT_BASELINE: 'ux/base.json',
    });
    expect(inputs.personas.map((p) => p.id)).toEqual(['novice', 'low-vision']);
    expect(inputs).toMatchObject({ runs: 3, maxSteps: 10, concurrency: 4, failOnNewHigh: false, baseline: 'ux/base.json' });
  });

  it.each([
    [{ INPUT_TASK: 'x' }, /"url" is required/],
    [{ INPUT_URL: 'https://a.test' }, /"task" is required/],
    [{ ...base, INPUT_URL: 'ftp://a.test' }, /http\(s\) URL/],
    [{ ...base, INPUT_URL: 'not a url' }, /http\(s\) URL/],
    [{ ...base, INPUT_RUNS: '0' }, /positive integer/],
    [{ ...base, INPUT_RUNS: '1.5' }, /positive integer/],
    [{ ...base, 'INPUT_FAIL-ON-NEW-HIGH': 'yes' }, /"true" or "false"/],
    [{ ...base, INPUT_PERSONAS: 'nobody' }, /nobody/],
  ])('rejects bad input %#', (env, message) => {
    expect(() => readInputs(env)).toThrow(ConfigError);
    expect(() => readInputs(env)).toThrow(message);
  });
});
