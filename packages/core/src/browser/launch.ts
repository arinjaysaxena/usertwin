import { chromium, firefox, webkit, type Browser, type BrowserType } from 'playwright';
import { ConfigError } from '../errors.js';

export const BROWSER_NAMES = ['chromium', 'firefox', 'webkit'] as const;
export type BrowserName = (typeof BROWSER_NAMES)[number];

export interface LaunchOptions {
  headless?: boolean;
  /** Which engine to drive; defaults to `USERTWIN_BROWSER`, then Chromium. */
  browser?: BrowserName;
  /**
   * Overrides `USERTWIN_BROWSER_PATH` (and, for Chromium, the older `USERTWIN_CHROMIUM_PATH`);
   * use a system browser instead of Playwright's download.
   */
  executablePath?: string;
}

/** Validate a browser name from a flag or environment variable. */
export function parseBrowserName(raw: string): BrowserName {
  const name = raw.trim().toLowerCase();
  const found = BROWSER_NAMES.find((n) => n === name);
  if (!found) throw new ConfigError(`browser must be one of ${BROWSER_NAMES.join(', ')}, got "${raw}"`);
  return found;
}

/** The engine to use when nothing is passed explicitly: `USERTWIN_BROWSER` or Chromium. */
export function defaultBrowserName(env: NodeJS.ProcessEnv = process.env): BrowserName {
  const raw = env.USERTWIN_BROWSER;
  return raw !== undefined && raw.trim() !== '' ? parseBrowserName(raw) : 'chromium';
}

/** The browser executable override for `name`, from the environment, if any. */
export function executablePathFromEnv(name: BrowserName, env: NodeJS.ProcessEnv = process.env): string | undefined {
  const generic = env.USERTWIN_BROWSER_PATH;
  if (generic !== undefined && generic !== '') return generic;
  const legacy = env.USERTWIN_CHROMIUM_PATH;
  return name === 'chromium' && legacy !== undefined && legacy !== '' ? legacy : undefined;
}

const TYPES: Record<BrowserName, BrowserType> = { chromium, firefox, webkit };

/** Launch Chromium, Firefox or WebKit, honouring the executable-path environment variables. */
export async function launchBrowser(options: LaunchOptions = {}): Promise<Browser> {
  const name = options.browser ?? defaultBrowserName();
  const executablePath = options.executablePath ?? executablePathFromEnv(name);
  try {
    return await TYPES[name].launch({
      headless: options.headless ?? true,
      ...(executablePath ? { executablePath } : {}),
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    if (/executable doesn't exist|install/i.test(message)) {
      throw new ConfigError(`${name} is not installed. Run: pnpm exec playwright install ${name} (or set USERTWIN_BROWSER_PATH).`);
    }
    throw e;
  }
}

/** Launch Chromium (kept for callers that need that engine specifically). */
export async function launchChromium(options: Omit<LaunchOptions, 'browser'> = {}): Promise<Browser> {
  return launchBrowser({ ...options, browser: 'chromium' });
}
