import type { Browser, BrowserContext, BrowserContextOptions, Page } from 'playwright';
import type { Persona } from '../personas.js';

/** Chrome DevTools network conditions; throughput is in bytes per second, latency in ms. */
export interface NetworkProfile {
  latencyMs: number;
  downloadBps: number;
  uploadBps: number;
}

/** The profile a persona's `network` setting stands for (`none` means no throttling). */
export const NETWORK_PROFILES: Readonly<Record<Exclude<Persona['network'], 'none'>, NetworkProfile>> = {
  // Matches the DevTools "Slow 3G" preset: 400 kbit/s each way with ~2 s round trips.
  'slow-3g': { latencyMs: 2000, downloadBps: 50_000, uploadBps: 50_000 },
};

/** CSS filter that approximates reduced acuity and contrast sensitivity. */
export const LOW_VISION_FILTER = 'blur(2px) contrast(0.7) brightness(1.08)';
export const VISION_STYLE_ID = '__usertwin_vision__';

const MOBILE_UA =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36';

/** Pure mapping from a persona's device and language settings to Playwright context options. */
export function contextOptionsFor(persona: Persona): BrowserContextOptions {
  const { viewport, touch } = persona.device;
  const options: BrowserContextOptions = {
    viewport: { ...viewport },
    locale: persona.language,
    hasTouch: touch,
    isMobile: touch,
    deviceScaleFactor: touch ? 2 : 1,
  };
  if (touch) options.userAgent = MOBILE_UA;
  return options;
}

/** The minimal CDP session surface used here, so tests can substitute a recorder. */
export interface CdpSession {
  send(method: string, params?: Record<string, unknown>): Promise<unknown>;
}

/** Throttle the page's network through CDP. Returns the session so callers can detach it. */
export async function applyNetworkProfile(
  session: CdpSession,
  profile: NetworkProfile,
): Promise<void> {
  await session.send('Network.enable');
  await session.send('Network.emulateNetworkConditions', {
    offline: false,
    latency: profile.latencyMs,
    downloadThroughput: profile.downloadBps,
    uploadThroughput: profile.uploadBps,
  });
}

export interface PersonaSession {
  context: BrowserContext;
  page: Page;
  persona: Persona;
  close(): Promise<void>;
}

/** Open a page that looks and behaves like the persona's device and connection. */
export async function openPersonaSession(browser: Browser, persona: Persona): Promise<PersonaSession> {
  const context = await browser.newContext(contextOptionsFor(persona));
  try {
    const page = await context.newPage();
    if (persona.network !== 'none') {
      const session = await context.newCDPSession(page);
      await applyNetworkProfile(session, NETWORK_PROFILES[persona.network]);
    }
    return { context, page, persona, close: () => context.close() };
  } catch (e) {
    await context.close();
    throw e;
  }
}

/**
 * Run `fn` (typically a screenshot) with the persona's vision filter applied to the page body.
 * The filter targets `body` so the set-of-marks overlay, which lives on the root element, stays
 * sharp. The filter is always removed afterwards, even if `fn` throws.
 */
export async function withVision<T>(page: Page, vision: Persona['vision'], fn: () => Promise<T>): Promise<T> {
  if (vision === 'normal') return fn();
  await page.evaluate(
    ({ id, filter }) => {
      const style = document.createElement('style');
      style.id = id;
      style.textContent = `body { filter: ${filter} !important; }`;
      document.head.appendChild(style);
    },
    { id: VISION_STYLE_ID, filter: LOW_VISION_FILTER },
  );
  try {
    return await fn();
  } finally {
    await page.evaluate((id) => {
      document.getElementById(id)?.remove();
    }, VISION_STYLE_ID);
  }
}
