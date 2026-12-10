import { describe, expect, it } from 'vitest';
import { ConfigError, defaultBrowserName, executablePathFromEnv, parseBrowserName } from '../src/index.js';

describe('parseBrowserName', () => {
  it('accepts the three engines case-insensitively', () => {
    expect(parseBrowserName('Firefox')).toBe('firefox');
    expect(parseBrowserName(' webkit ')).toBe('webkit');
    expect(parseBrowserName('chromium')).toBe('chromium');
  });

  it('rejects anything else with the valid choices', () => {
    expect(() => parseBrowserName('safari')).toThrow(ConfigError);
    expect(() => parseBrowserName('safari')).toThrow(/chromium, firefox, webkit/);
  });
});

describe('defaultBrowserName', () => {
  it('defaults to chromium and honours USERTWIN_BROWSER', () => {
    expect(defaultBrowserName({})).toBe('chromium');
    expect(defaultBrowserName({ USERTWIN_BROWSER: '' })).toBe('chromium');
    expect(defaultBrowserName({ USERTWIN_BROWSER: 'webkit' })).toBe('webkit');
    expect(() => defaultBrowserName({ USERTWIN_BROWSER: 'ie' })).toThrow(ConfigError);
  });
});

describe('executablePathFromEnv', () => {
  it('prefers USERTWIN_BROWSER_PATH for every engine', () => {
    const env = { USERTWIN_BROWSER_PATH: '/b/any', USERTWIN_CHROMIUM_PATH: '/b/chromium' };
    expect(executablePathFromEnv('firefox', env)).toBe('/b/any');
    expect(executablePathFromEnv('chromium', env)).toBe('/b/any');
  });

  it('keeps USERTWIN_CHROMIUM_PATH working for Chromium only', () => {
    const env = { USERTWIN_CHROMIUM_PATH: '/b/chromium' };
    expect(executablePathFromEnv('chromium', env)).toBe('/b/chromium');
    expect(executablePathFromEnv('webkit', env)).toBeUndefined();
    expect(executablePathFromEnv('chromium', {})).toBeUndefined();
  });
});
