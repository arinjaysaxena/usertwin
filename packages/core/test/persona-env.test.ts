import { fileURLToPath } from 'node:url';
import type { Browser } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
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
  observe,
  openPersonaSession,
  serveStatic,
  withVision,
  type CdpSession,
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
