import { describe, expect, it } from 'vitest';
import { ConfigError, DEFAULTS, loadConfig } from '../src/index.js';

describe('loadConfig', () => {
  it('defaults to local Ollama', () => {
    const c = loadConfig({});
    expect(c.baseUrl).toBe('http://localhost:11434/v1');
    expect(c.model).toBe(DEFAULTS.model);
    expect(c.maxSessions).toBe(DEFAULTS.maxSessions);
  });

  it('applies overrides over env over defaults and trims trailing slashes', () => {
    const c = loadConfig(
      { USERTWIN_BASE_URL: 'http://x/v1/', USERTWIN_MODEL: 'a', USERTWIN_MAX_STEPS: '5' },
      { model: 'b' },
    );
    expect([c.baseUrl, c.model, c.maxSteps]).toEqual(['http://x/v1', 'b', 5]);
  });

  it.each(['0', '-3', '2.5', 'abc'])('rejects invalid maxSteps %s', (v) => {
    expect(() => loadConfig({ USERTWIN_MAX_STEPS: v })).toThrow(/maxSteps must be a positive integer/);
  });

  it('rejects an invalid base URL with a ConfigError', () => {
    expect(() => loadConfig({ USERTWIN_BASE_URL: 'not a url' })).toThrow(ConfigError);
  });
});
