import { chromium, type Browser } from 'playwright';

export interface LaunchOptions {
  headless?: boolean;
  /** Overrides `USERTWIN_CHROMIUM_PATH`; use a system Chromium instead of Playwright's download. */
  executablePath?: string;
}

/** Launch Chromium, honouring `USERTWIN_CHROMIUM_PATH` for environments without Playwright's browser. */
export async function launchChromium(options: LaunchOptions = {}): Promise<Browser> {
  const fromEnv = process.env.USERTWIN_CHROMIUM_PATH;
  const executablePath = options.executablePath ?? (fromEnv !== undefined && fromEnv !== '' ? fromEnv : undefined);
  return chromium.launch({
    headless: options.headless ?? true,
    ...(executablePath ? { executablePath } : {}),
  });
}
