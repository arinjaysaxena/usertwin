import { readFileSync } from 'node:fs';
import { ConfigError } from '../errors.js';
import type { Browser, BrowserContext, BrowserContextOptions, Page } from 'playwright';
import type { Persona } from '../personas.js';
import type { BrowserName } from './launch.js';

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

const MOBILE_SAFARI_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
const MOBILE_UA =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36';

/** Pure mapping from a persona's device, language and system preferences to Playwright context options. */
export function contextOptionsFor(persona: Persona, engine: BrowserName = 'chromium'): BrowserContextOptions {
  const { viewport, touch } = persona.device;
  const zoom = persona.preferences?.zoom ?? 1;
  // Browser zoom shrinks the CSS viewport and magnifies it by the same factor, so the page reflows
  // as it does for a person who zoomed in, while screenshots keep their pixel size.
  const options: BrowserContextOptions = {
    viewport: { width: Math.round(viewport.width / zoom), height: Math.round(viewport.height / zoom) },
    locale: persona.language,
    hasTouch: touch,
    deviceScaleFactor: (touch ? 2 : 1) * zoom,
  };
  // Firefox has no mobile emulation mode; touch and the viewport still apply.
  if (engine !== 'firefox') options.isMobile = touch;
  const { colorScheme, reducedMotion, highContrast } = persona.preferences ?? {};
  if (colorScheme !== undefined) options.colorScheme = colorScheme;
  if (reducedMotion !== undefined) options.reducedMotion = reducedMotion ? 'reduce' : 'no-preference';
  // WebKit cannot emulate forced colors.
  if (highContrast !== undefined && engine !== 'webkit') options.forcedColors = highContrast ? 'active' : 'none';
  if (touch) options.userAgent = engine === 'webkit' ? MOBILE_SAFARI_UA : MOBILE_UA;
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

/** Milliseconds a response of `bytes` should take to arrive under `profile`. */
export function responseDelayMs(profile: NetworkProfile, bytes: number): number {
  return profile.latencyMs + (bytes / profile.downloadBps) * 1000;
}

/**
 * Throttle every request of `context` by delaying its response. This is the fallback for engines
 * without a Chrome DevTools Protocol session: it models latency and download throughput per
 * response, which is coarser than CDP but behaves the same way for page loads and fetches.
 */
export async function applyRouteThrottle(context: BrowserContext, profile: NetworkProfile): Promise<void> {
  await context.route('**/*', async (route) => {
    const request = route.request();
    if (!/^https?:/.test(request.url())) return route.continue();
    const upload = request.postDataBuffer()?.length ?? 0;
    let response;
    try {
      response = await route.fetch();
    } catch {
      return route.abort();
    }
    const body = await response.body();
    const wait = responseDelayMs(profile, body.length) + (upload / profile.uploadBps) * 1000;
    await new Promise((done) => setTimeout(done, wait));
    return route.fulfill({ response, body });
  });
}

/** Cookies and local storage to start every session with, in Playwright's storage-state format. */
export type StorageState = Exclude<NonNullable<BrowserContextOptions['storageState']>, string>;

/**
 * Read a Playwright storage-state file (for example one saved with `context.storageState({ path })`
 * after logging in) so sessions can test pages behind a login. Throws a ConfigError naming the
 * file when it is missing, is not JSON or does not have the cookies/origins shape.
 */
export function loadStorageState(path: string): StorageState {
  let data: unknown;
  try {
    data = JSON.parse(readFileSync(path, 'utf8'));
  } catch (e) {
    const reason = e instanceof SyntaxError ? 'is not valid JSON' : `cannot be read (${e instanceof Error ? e.message : String(e)})`;
    throw new ConfigError(`Storage state file ${path} ${reason}`);
  }
  const shape = data as { cookies?: unknown; origins?: unknown } | null;
  if (typeof shape !== 'object' || shape === null || Array.isArray(shape)) {
    throw new ConfigError(`Storage state file ${path} must be a JSON object with "cookies" and "origins" arrays`);
  }
  const cookies = shape.cookies ?? [];
  const origins = shape.origins ?? [];
  if (!Array.isArray(cookies) || !Array.isArray(origins)) {
    throw new ConfigError(`Storage state file ${path} must have "cookies" and "origins" as arrays`);
  }
  if (cookies.length === 0 && origins.length === 0) throw new ConfigError(`Storage state file ${path} holds no cookies and no local storage`);
  return data as StorageState;
}

export interface PersonaSessionOptions {
  /** Start the browser context signed in: see {@link loadStorageState}. */
  storageState?: StorageState | undefined;
}

export interface PersonaSession {
  context: BrowserContext;
  page: Page;
  persona: Persona;
  close(): Promise<void>;
}

/** Open a page that looks and behaves like the persona's device and connection. */
export async function openPersonaSession(browser: Browser, persona: Persona, options: PersonaSessionOptions = {}): Promise<PersonaSession> {
  const engine = browser.browserType().name() as BrowserName;
  const contextOptions = contextOptionsFor(persona, engine);
  if (options.storageState) contextOptions.storageState = options.storageState;
  const context = await browser.newContext(contextOptions);
  try {
    const page = await context.newPage();
    if (persona.network !== 'none') {
      const profile = NETWORK_PROFILES[persona.network];
      if (engine === 'chromium') await applyNetworkProfile(await context.newCDPSession(page), profile);
      else await applyRouteThrottle(context, profile);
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
