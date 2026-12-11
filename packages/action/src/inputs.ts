import { ConfigError, parseBrowserName, parsePersonaList, type BrowserName, type Persona } from '@usertwin/core';

export interface ActionInputs {
  url: string;
  /** One task per line of the `task` input; several tasks run as a journey. */
  tasks: string[];
  personas: Persona[];
  runs: number;
  /** Path of the baseline findings file, relative to the repository root. */
  baseline: string;
  failOnNewHigh: boolean;
  maxSteps: number;
  /** Sessions run at the same time. */
  concurrency: number;
  /** Engine the synthetic users drive; undefined means Chromium (or USERTWIN_BROWSER). */
  browser: BrowserName | undefined;
  /** Playwright storage-state file (cookies, local storage) to start the sessions signed in. */
  storageState: string | undefined;
  /** Where the sessions and findings of this run are written. */
  out: string;
  model: string | undefined;
  baseUrl: string | undefined;
  /** Token for commenting on the pull request; without one the comment is skipped. */
  githubToken: string | undefined;
}

type Env = Readonly<Record<string, string | undefined>>;

/** GitHub exposes `with:` inputs as `INPUT_<NAME>` with spaces replaced by underscores, upper-cased. */
function input(env: Env, name: string): string {
  return (env[`INPUT_${name.replace(/ /g, '_').toUpperCase()}`] ?? '').trim();
}

function intInput(env: Env, name: string, fallback: number): number {
  const raw = input(env, name);
  if (raw === '') return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1) throw new ConfigError(`Input "${name}" must be a positive integer, got "${raw}"`);
  return n;
}

function boolInput(env: Env, name: string, fallback: boolean): boolean {
  const raw = input(env, name).toLowerCase();
  if (raw === '') return fallback;
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  throw new ConfigError(`Input "${name}" must be "true" or "false", got "${raw}"`);
}

/** Read and validate the action's inputs; throws ConfigError with a message fit for a workflow log. */
export function readInputs(env: Env): ActionInputs {
  const url = input(env, 'url');
  if (url === '') throw new ConfigError('Input "url" is required: the preview URL to test');
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') throw new Error('protocol');
  } catch {
    throw new ConfigError(`Input "url" must be an http(s) URL, got "${url}"`);
  }
  const tasks = input(env, 'task')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '');
  if (tasks.length === 0) throw new ConfigError('Input "task" is required: what the synthetic users should try to do');
  const personas = parsePersonaList(input(env, 'personas') || 'novice');
  return {
    url,
    tasks,
    personas,
    runs: intInput(env, 'runs', 1),
    baseline: input(env, 'baseline') || '.usertwin/baseline.json',
    failOnNewHigh: boolInput(env, 'fail-on-new-high', true),
    maxSteps: intInput(env, 'max-steps', 25),
    concurrency: intInput(env, 'concurrency', 1),
    browser: input(env, 'browser') === '' ? undefined : parseBrowserName(input(env, 'browser')),
    storageState: input(env, 'storage-state') || undefined,
    out: input(env, 'out') || '.usertwin',
    model: input(env, 'model') || undefined,
    baseUrl: input(env, 'base-url') || undefined,
    githubToken: input(env, 'github-token') || (env.GITHUB_TOKEN ?? '') || undefined,
  };
}
