import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Browser } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  ConfigError,
  LOW_VISION_FILTER,
  NETWORK_PROFILES,
  applyNetworkProfile,
  applyRouteThrottle,
  responseDelayMs,
  applyRouteThrottle,
  responseDelayMs,
  contextOptionsFor,
  getPersona,
  launchChromium,
  loadStorageState,
  observe,
  openPersonaSession,
  serveStatic,
  withVision,
  type CdpSession,
  type Persona,
  type StaticServer,
} from '../src/index.js';

const APPS = fileURLToPath(new URL('../../../test/apps/', import.meta.url));

describe('contextOptionsFor', () => {
  it('maps a phone persona to a touch, mobile context with its viewport and language', () => {
    const options = contextOptionsFor(getPersona('mobile-impatient'));
    expect(options).toMatchObject({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
      locale: 'en',
    });
    expect(options.userAgent).toContain('Mobile');
  });

  it('keeps desktop personas non-touch with the default user agent', () => {
    const options = contextOptionsFor(getPersona('novice'));
    expect(options).toMatchObject({ viewport: { width: 1280, height: 800 }, hasTouch: false, isMobile: false });
    expect(options.userAgent).toBeUndefined();
  });
});

describe('contextOptionsFor per engine', () => {
  it('omits isMobile on Firefox, which cannot emulate it, but keeps touch and viewport', () => {
    const options = contextOptionsFor(getPersona('mobile-impatient'), 'firefox');
    expect(options).toMatchObject({ viewport: { width: 390, height: 844 }, hasTouch: true });
    expect('isMobile' in options).toBe(false);
  });

  it('uses a Safari user agent for touch personas on WebKit', () => {
    const options = contextOptionsFor(getPersona('mobile-impatient'), 'webkit');
    expect(options.isMobile).toBe(true);
    expect(options.userAgent).toContain('iPhone');
  });
});

describe('contextOptionsFor preferences', () => {
  const night = { ...getPersona('novice'), preferences: { colorScheme: 'dark', reducedMotion: true, highContrast: true } } as const;

  it('maps system preferences to media emulation options', () => {
    expect(contextOptionsFor(night)).toMatchObject({ colorScheme: 'dark', reducedMotion: 'reduce', forcedColors: 'active' });
    const explicit = { ...getPersona('novice'), preferences: { colorScheme: 'light', reducedMotion: false, highContrast: false } } as const;
    expect(contextOptionsFor(explicit)).toMatchObject({ colorScheme: 'light', reducedMotion: 'no-preference', forcedColors: 'none' });
  });

  it('leaves the browser defaults alone when a persona sets no preferences', () => {
    const options = contextOptionsFor(getPersona('novice'));
    expect('colorScheme' in options || 'reducedMotion' in options || 'forcedColors' in options).toBe(false);
    expect(Object.keys(contextOptionsFor({ ...night, preferences: {} }))).toEqual(Object.keys(options));
  });

  it('skips forced colors on WebKit, which cannot emulate them', () => {
    const options = contextOptionsFor(night, 'webkit');
    expect(options).toMatchObject({ colorScheme: 'dark', reducedMotion: 'reduce' });
    expect('forcedColors' in options).toBe(false);
    expect(contextOptionsFor(night, 'firefox')).toMatchObject({ forcedColors: 'active' });
  });
});

describe('contextOptionsFor zoom', () => {
  it('shrinks the CSS viewport and magnifies it by the same factor', () => {
    const zoomed = { ...getPersona('novice'), preferences: { zoom: 2 } };
    expect(contextOptionsFor(zoomed)).toMatchObject({ viewport: { width: 640, height: 400 }, deviceScaleFactor: 2 });
    const phone = { ...getPersona('mobile-impatient'), preferences: { zoom: 1.5 } };
    expect(contextOptionsFor(phone)).toMatchObject({ viewport: { width: 260, height: 563 }, deviceScaleFactor: 3 });
  });

  it('changes nothing without a zoom or at 100 %', () => {
    const plain = contextOptionsFor(getPersona('novice'));
    expect(plain).toMatchObject({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
    expect(contextOptionsFor({ ...getPersona('novice'), preferences: { zoom: 1 } })).toEqual(plain);
  });
});

describe('responseDelayMs', () => {
  it('adds latency and transfer time at the profile throughput', () => {
    expect(responseDelayMs({ latencyMs: 100, downloadBps: 1000, uploadBps: 1000 }, 500)).toBe(600);
    expect(responseDelayMs({ latencyMs: 2000, downloadBps: 50_000, uploadBps: 50_000 }, 0)).toBe(2000);
  });
});

describe('contextOptionsFor per engine', () => {
  it('omits isMobile on Firefox, which cannot emulate it, but keeps touch and viewport', () => {
    const options = contextOptionsFor(getPersona('mobile-impatient'), 'firefox');
    expect(options).toMatchObject({ viewport: { width: 390, height: 844 }, hasTouch: true });
    expect('isMobile' in options).toBe(false);
  });

  it('uses a Safari user agent for touch personas on WebKit', () => {
    const options = contextOptionsFor(getPersona('mobile-impatient'), 'webkit');
    expect(options.isMobile).toBe(true);
    expect(options.userAgent).toContain('iPhone');
  });
});

describe('responseDelayMs', () => {
  it('adds latency and transfer time at the profile throughput', () => {
    expect(responseDelayMs({ latencyMs: 100, downloadBps: 1000, uploadBps: 1000 }, 500)).toBe(600);
    expect(responseDelayMs({ latencyMs: 2000, downloadBps: 50_000, uploadBps: 50_000 }, 0)).toBe(2000);
  });
});

describe('applyNetworkProfile', () => {
  it('enables the Network domain, then sends the throttling parameters', async () => {
    const calls: [string, Record<string, unknown> | undefined][] = [];
    const session: CdpSession = {
      send: (method, params) => {
        calls.push([method, params]);
        return Promise.resolve({});
      },
    };
    await applyNetworkProfile(session, NETWORK_PROFILES['slow-3g']);
    expect(calls).toEqual([
      ['Network.enable', undefined],
      [
        'Network.emulateNetworkConditions',
        { offline: false, latency: 2000, downloadThroughput: 50_000, uploadThroughput: 50_000 },
      ],
    ]);
  });
});

describe('persona browser environment', () => {
  let server: StaticServer;
  let browser: Browser;
  beforeAll(async () => {
    server = await serveStatic(APPS);
    browser = await launchChromium();
  });
  afterAll(async () => {
    await browser.close();
    await server.close();
  });

  it('shows the page the media preferences of the persona', async () => {
    const probe = `<p id="r"></p><script>
      const q = (m) => matchMedia(m).matches;
      document.getElementById('r').textContent = [q('(prefers-color-scheme: dark)'), q('(prefers-reduced-motion: reduce)'), q('(forced-colors: active)')].join();
    </script>`;
    const read = async (persona: Persona): Promise<string> => {
      const session = await openPersonaSession(browser, persona);
      try {
        await session.page.setContent(probe);
        return await session.page.locator('#r').innerText();
      } finally {
        await session.close();
      }
    };
    const novice = getPersona('novice');
    expect(await read(novice)).toBe('false,false,false');
    expect(await read({ ...novice, preferences: { colorScheme: 'dark', reducedMotion: true, highContrast: true } })).toBe('true,true,true');
    expect(await read({ ...novice, preferences: { reducedMotion: true } })).toBe('false,true,false');
  });

  it('lays a zoomed persona out in fewer CSS pixels so wide content overflows', async () => {
    const wide = '<div id="w" style="width: 900px; height: 20px"></div><p>wide</p>';
    const read = async (persona: Persona) => {
      const session = await openPersonaSession(browser, persona);
      try {
        await session.page.setContent(wide);
        const facts = await session.page.evaluate(() => ({
          width: window.innerWidth,
          ratio: window.devicePixelRatio,
          scrolls: document.documentElement.scrollWidth > window.innerWidth,
        }));
        const shot = await session.page.screenshot();
        return { facts, pixelWidth: shot.readUInt32BE(16) };
      } finally {
        await session.close();
      }
    };
    const novice = getPersona('novice');
    expect(await read(novice)).toEqual({ facts: { width: 1280, ratio: 1, scrolls: false }, pixelWidth: 1280 });
    expect(await read({ ...novice, preferences: { zoom: 2 } })).toEqual({
      facts: { width: 640, ratio: 2, scrolls: true },
      pixelWidth: 1280,
    });
  });

  it('gives the phone persona a coarse-pointer 390px device', async () => {
    const session = await openPersonaSession(browser, getPersona('mobile-impatient'));
    // `network: slow-3g` would make a real page load take seconds, so render inline markup.
    await session.page.setContent('<meta name="viewport" content="width=device-width, initial-scale=1"><p>hi</p>');
    const facts = await session.page.evaluate(() => ({
      width: window.innerWidth,
      coarse: matchMedia('(pointer: coarse)').matches,
      touchPoints: navigator.maxTouchPoints,
      lang: navigator.language,
    }));
    expect(facts.width).toBe(390);
    expect(facts.coarse).toBe(true);
    expect(facts.touchPoints).toBeGreaterThan(0);
    expect(facts.lang).toBe('en');
    await session.close();
  });

  it('gives the desktop persona a fine pointer and no touch', async () => {
    const session = await openPersonaSession(browser, getPersona('novice'));
    const facts = await session.page.evaluate(() => ({
      width: window.innerWidth,
      fine: matchMedia('(pointer: fine)').matches,
      touchPoints: navigator.maxTouchPoints,
    }));
    expect(facts).toEqual({ width: 1280, fine: true, touchPoints: 0 });
    await session.close();
  });

  it('really throttles the network when a profile is applied', async () => {
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto(`${server.url}/below-fold/`);
    const timed = () =>
      page.evaluate(async (url) => {
        const t0 = performance.now();
        await fetch(url, { cache: 'no-store' });
        return performance.now() - t0;
      }, `${server.url}/below-fold/`);
    const fast = await timed();
    await applyNetworkProfile(await context.newCDPSession(page), { latencyMs: 600, downloadBps: 1_000_000, uploadBps: 1_000_000 });
    const slow = await timed();
    expect(slow).toBeGreaterThanOrEqual(550);
    expect(fast).toBeLessThan(slow);
    await context.close();
  });

  it('throttles through request routing, the path engines without CDP use', async () => {
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto(`${server.url}/below-fold/`);
    const timed = () =>
      page.evaluate(async (url) => {
        const t0 = performance.now();
        const body = await (await fetch(url, { cache: 'no-store' })).text();
        return { ms: performance.now() - t0, length: body.length };
      }, `${server.url}/below-fold/`);
    const fast = await timed();
    await applyRouteThrottle(context, { latencyMs: 600, downloadBps: 1_000_000, uploadBps: 1_000_000 });
    const slow = await timed();
    expect(slow.ms).toBeGreaterThanOrEqual(550);
    expect(slow.length).toBe(fast.length);
    await context.close();
  });

  it('throttles through request routing, the path engines without CDP use', async () => {
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto(`${server.url}/below-fold/`);
    const timed = () =>
      page.evaluate(async (url) => {
        const t0 = performance.now();
        const body = await (await fetch(url, { cache: 'no-store' })).text();
        return { ms: performance.now() - t0, length: body.length };
      }, `${server.url}/below-fold/`);
    const fast = await timed();
    await applyRouteThrottle(context, { latencyMs: 600, downloadBps: 1_000_000, uploadBps: 1_000_000 });
    const slow = await timed();
    expect(slow.ms).toBeGreaterThanOrEqual(550);
    expect(slow.length).toBe(fast.length);
    await context.close();
  });

  it('screenshots low-vision personas through a filter and always removes it', async () => {
    const session = await openPersonaSession(browser, getPersona('low-vision'));
    await session.page.goto(`${server.url}/low-contrast/`);
    const normal = await observe(session.page, { vision: 'normal' });
    const low = await observe(session.page, { vision: 'low' });
    expect(low.screenshot.equals(normal.screenshot)).toBe(false);
    expect(await session.page.evaluate(() => getComputedStyle(document.body).filter)).toBe('none');
    expect(await session.page.locator('#__usertwin_vision__').count()).toBe(0);
    await session.close();
  });

  it('applies the filter to the body only while the callback runs, and cleans up on error', async () => {
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto(`${server.url}/low-contrast/`);
    const during = await withVision(page, 'low', () => page.evaluate(() => getComputedStyle(document.body).filter));
    expect(during).toBe(LOW_VISION_FILTER);
    await expect(
      withVision(page, 'low', () => Promise.reject(new Error('boom'))),
    ).rejects.toThrow('boom');
    expect(await page.locator('#__usertwin_vision__').count()).toBe(0);
    await context.close();
  });
});

describe('loadStorageState', () => {
  const write = (content: string): { dir: string; file: string } => {
    const dir = mkdtempSync(join(tmpdir(), 'usertwin-state-'));
    const file = join(dir, 'state.json');
    writeFileSync(file, content);
    return { dir, file };
  };

  it('reads a storage-state file', () => {
    const { dir, file } = write(JSON.stringify({ cookies: [{ name: 'sid', value: '1', domain: 'localhost', path: '/', expires: -1, httpOnly: false, secure: false, sameSite: 'Lax' }], origins: [] }));
    try {
      expect(loadStorageState(file).cookies).toHaveLength(1);
    } finally {
      rmSync(dir, { recursive: true });
    }
  });

  it('explains a missing, malformed, mis-shaped or empty file', () => {
    const [malformed, array, notArrays, empty] = [write('{ nope'), write('[]'), write('{"cookies":"x"}'), write('{"cookies":[],"origins":[]}')] as const;
    const bad = [malformed, array, notArrays, empty];
    try {
      expect(() => loadStorageState(join(malformed.dir, 'absent.json'))).toThrow(/cannot be read/);
      expect(() => loadStorageState(malformed.file)).toThrow(/not valid JSON/);
      expect(() => loadStorageState(array.file)).toThrow(/JSON object/);
      expect(() => loadStorageState(notArrays.file)).toThrow(/arrays/);
      expect(() => loadStorageState(empty.file)).toThrow(ConfigError);
      expect(() => loadStorageState(empty.file)).toThrow(/no cookies/);
    } finally {
      for (const { dir } of bad) rmSync(dir, { recursive: true });
    }
  });
});

describe('openPersonaSession with a storage state', () => {
  let server: StaticServer;
  let browser: Browser;
  beforeAll(async () => {
    server = await serveStatic(APPS);
    browser = await launchChromium();
  });
  afterAll(async () => {
    await browser.close();
    await server.close();
  });

  it('starts signed in: the cookie is sent and local storage is restored', async () => {
    const { origin, hostname } = new URL(server.url);
    const session = await openPersonaSession(browser, getPersona('novice'), {
      storageState: {
        cookies: [{ name: 'sid', value: 'abc', domain: hostname, path: '/', expires: -1, httpOnly: false, secure: false, sameSite: 'Lax' }],
        origins: [{ origin, localStorage: [{ name: 'token', value: 't-1' }] }],
      },
    });
    try {
      await session.page.goto(`${server.url}/below-fold/`);
      const seen = await session.page.evaluate(() => ({ cookie: document.cookie, token: localStorage.getItem('token') }));
      expect(seen).toEqual({ cookie: 'sid=abc', token: 't-1' });
    } finally {
      await session.close();
    }
  });

  it('starts signed out without one', async () => {
    const session = await openPersonaSession(browser, getPersona('novice'));
    try {
      await session.page.goto(`${server.url}/below-fold/`);
      expect(await session.page.evaluate(() => document.cookie)).toBe('');
    } finally {
      await session.close();
    }
  });
});
