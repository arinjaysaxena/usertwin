import test from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig, DEFAULTS } from '../src/config.js';

test('defaults to local Ollama', () => {
  const c = loadConfig({});
  assert.equal(c.baseUrl, 'http://localhost:11434/v1');
  assert.equal(c.model, DEFAULTS.model);
});

test('env vars and overrides apply in order, trailing slash trimmed', () => {
  const c = loadConfig(
    { USERTWIN_BASE_URL: 'http://x/v1/', USERTWIN_MODEL: 'a', USERTWIN_MAX_STEPS: '5' },
    { model: 'b' },
  );
  assert.deepEqual([c.baseUrl, c.model, c.maxSteps], ['http://x/v1', 'b', 5]);
});

test('rejects invalid maxSteps', () => {
  assert.throws(() => loadConfig({ USERTWIN_MAX_STEPS: '0' }), /positive integer/);
});
