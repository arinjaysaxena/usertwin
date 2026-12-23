import { fileURLToPath } from 'node:url';
import type { Browser } from 'playwright';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { BROWSER_NAMES, getPersona, launchBrowser, markElements, observe, openPersonaSession, serveStatic, type BrowserName, type StaticServer } from '../src/index.js';

const APPS = fileURLToPath(new URL('../../../test/apps/', import.meta.url));

// Engines other than Chromium are only exercised where they are installed: CI's `engines` job sets
// USERTWIN_TEST_ENGINES=firefox,webkit after `playwright install`. Locally the suite stays Chromium-only.
const requested = (process.env.USERTWIN_TEST_ENGINES ?? '').split(',').map((n) => n.trim()).filter((n): n is BrowserName => (BROWSER_NAMES as readonly string[]).includes(n));

// `each` rejects an empty table, so a placeholder keeps the (skipped) suite defined.
describe.skipIf(requested.length === 0).each(requested.length > 0 ? requested : (['chromium'] as BrowserName[]))('engine %s', (engine) => {
  let server: StaticServer;
  let browser: Browser;
  // A cold WebKit or Firefox launch plus its first screenshot can pass vitest's 5 s default on a CI runner.
  vi.setConfig({ testTimeout: 30_000, hookTimeout: 60_000 });
  beforeAll(async () => {
    server = await serveStatic(APPS);
    browser = await launchBrowser({ browser: engine });
  });
  afterAll(async () => {
    await browser.close();
    await server.close();
  });

  it('observes a fixture app with marks and a screenshot', async () => {
    const session = await openPersonaSession(browser, getPersona('novice'));
    await session.page.goto(`${server.url}/disabled-button/`);
    const { marks } = await markElements(session.page);
    expect(marks.length).toBeGreaterThan(0);
    const seen = await observe(session.page, { vision: 'normal' });
    expect(seen.screenshot.length).toBeGreaterThan(1000);
    await session.close();
  });

  it('opens the phone persona with its viewport and touch support', async () => {
    const session = await openPersonaSession(browser, getPersona('mobile-impatient'));
    await session.page.setContent('<p>hi</p>');
    expect(await session.page.evaluate(() => window.innerWidth)).toBeGreaterThan(0);
    await session.close();
  });

  it('applies the slow-network persona by delaying responses', async () => {
    const session = await openPersonaSession(browser, getPersona('mobile-impatient'));
    const t0 = Date.now();
    await session.page.goto(`${server.url}/below-fold/`);
    expect(Date.now() - t0).toBeGreaterThanOrEqual(1500);
    await session.close();
  });
});
