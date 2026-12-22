import { parseArgs, type ParseArgsConfig } from 'node:util';
import { ConfigError, loadPersonaFile, parseBrowserName, type BrowserName, parsePersonaList, type Persona } from '@usertwin/core';

export const USAGE = `usertwin - send synthetic users through your web app and measure where they struggle

Usage:
  usertwin personas
  usertwin replay <session-id|session.json> [--sessions .usertwin/sessions] [--url <base-url>]
                     [--out .usertwin/replays] [--browser chromium|firefox|webkit] [--storage-state <file>]
                     [--junit <file>] [--summary <file>] [--annotations] [--headed] [--json]
  usertwin persona new "<description>" [--id <id>] [--out persona.json] [--model <name>]
                     [--base-url <url>] [--json]
  usertwin persona check <persona.json>... [--json]
  usertwin report [--sessions .usertwin/sessions] [--out .usertwin/report.html] [--json]
  usertwin findings [--sessions .usertwin/sessions] [--out .usertwin/findings.json] [--fail-on HIGH|MEDIUM|LOW]
                     [--ignore .usertwinignore] [--junit <file>] [--sarif <file>] [--annotations] [--summary <file>] [--json]
  usertwin issues --repo <owner/name> [--sessions .usertwin/sessions] [--min-severity MEDIUM] [--label usertwin]
                     [--screenshot-base-url <url>] [--ignore .usertwinignore] [--dry-run] [--json]
  usertwin diff <baseline.json> <current.json> [--tolerance 0] [--ignore .usertwinignore] [--annotations] [--summary <file>] [--junit <file>] [--sarif <file>] [--json]
  usertwin compare <urlA> <urlB> --task "<text>" [--task ...] [same options as run; --out defaults to .usertwin/compare]
                     [--junit <file>] [--summary <file>] [--fail-if-worse]
  usertwin run <url> --task "<text>" [--task "<next text>" ...] [--personas novice,low-vision] [--runs 1]
                     [--persona-file persona.json] [--out .usertwin/sessions] [--max-steps 25] [--max-sessions 30]
                     [--max-tokens <n>] [--concurrency <n>] [--storage-state <file>] [--dry-run]
                     [--junit <file>] [--summary <file>]
                     [--model <name>] [--base-url <url>] [--browser chromium|firefox|webkit] [--headed] [--json]

'compare' runs the same personas and tasks on two designs, one after the other, and sets completion, steps,
friction signals and findings side by side (A = first URL). Sessions and findings of each design are kept under
--out/a and --out/b, with the comparison in --out/compare.json. --max-tokens and --max-sessions apply to each
design separately. --summary appends the comparison as Markdown to a file (a GitHub job summary); --junit writes the sessions of
both designs as a JUnit XML report (with a gate case when --fail-if-worse is given); --fail-if-worse
exits 1 when A, the baseline, did better than B, the candidate, so a pipeline can stop a worse redesign.

--storage-state starts every session signed in: a Playwright storage-state JSON file (cookies and local storage),
for example saved with context.storageState({ path }) after logging in. Treat it like a password; keep it out of git.

--concurrency runs that many sessions at once, each in its own browser context (default 1).

Several --task flags form a journey: each persona does the tasks in order in the same browser
(cookies, storage and the current page carry over) and stops at the first task it does not finish.

'issues' files one GitHub issue per finding (token in GITHUB_TOKEN); findings already filed are skipped.
GitHub's API cannot upload images, so screenshots appear as images only with --screenshot-base-url, the
address where you publish the sessions directory; otherwise the issue names each screenshot file.

Env: USERTWIN_BASE_URL (default http://localhost:11434/v1), USERTWIN_MODEL, USERTWIN_API_KEY,
     USERTWIN_MAX_STEPS, USERTWIN_MAX_SESSIONS, USERTWIN_LLM_RETRIES (default 3), USERTWIN_LLM_TIMEOUT_MS (default 120000),
     USERTWIN_BROWSER (chromium, firefox or webkit),
     USERTWIN_BROWSER_PATH (use a system browser; USERTWIN_CHROMIUM_PATH still works for Chromium),
     USERTWIN_PRICE_INPUT and USERTWIN_PRICE_OUTPUT (cost per million tokens, for the estimate)

Exit codes: 0 every session completed the task (replay: reproduced), 1 at least one did not
(replay: diverged from the recording; diff: a new HIGH finding or a lower completion rate;
run: also when --max-tokens stopped the run early), 2 usage or runtime error (--dry-run exits 0)`;

export interface RunArgs {
  url: string;
  /** One or more tasks; with several they run as a journey, in order, in one browser. */
  tasks: string[];
  personas: Persona[];
  runs: number;
  out: string;
  headed: boolean;
  /** Engine to drive; undefined means USERTWIN_BROWSER, then Chromium. */
  browser: BrowserName | undefined;
  json: boolean;
  /** Sessions run at the same time, each in its own browser context. */
  concurrency: number;
  /** Stop starting sessions once the estimated token use reaches this many tokens. */
  maxTokens: number | undefined;
  /** Path of a Playwright storage-state file (cookies, local storage) every session starts with. */
  storageState: string | undefined;
  /** Print the plan and cost estimate, then exit without launching a browser. */
  dryRun: boolean;
  /** Write the run's sessions as a JUnit XML report to this file (`run` only). */
  junit: string | undefined;
  /** Append the run as a Markdown section to this file, e.g. a GitHub job summary (`run` only). */
  summary: string | undefined;
  overrides: { maxSteps?: string; maxSessions?: string; model?: string; baseUrl?: string };
}

export interface CompareArgs extends Omit<RunArgs, 'url'> {
  /** The two start URLs: the first is design A, the second design B. */
  urlA: string;
  urlB: string;
  /** Exit 1 when design A, the baseline, did better than design B, the candidate. */
  failIfWorse: boolean;
}

export interface ReplayArgs {
  /** A session id inside `sessions`, or the path of a session `.json` file. */
  session: string;
  sessions: string;
  out: string;
  /** Replay against this deployment instead of the recorded origin. */
  baseUrl: string | undefined;
  headed: boolean;
  browser: BrowserName | undefined;
  /** Path of a Playwright storage-state file to start the replay signed in. */
  storageState: string | undefined;
  /** Write the replay result as a JUnit XML report to this file. */
  junit: string | undefined;
  /** Append the replay result as a Markdown section to this file (a GitHub job summary). */
  summary: string | undefined;
  /** Print a diverged replay as a GitHub Actions error annotation. */
  annotations: boolean;
  json: boolean;
}

export interface PersonaNewArgs {
  description: string;
  id: string | undefined;
  /** Write the persona here instead of printing it. */
  out: string | undefined;
  json: boolean;
  overrides: { model?: string; baseUrl?: string };
}

export interface PersonaCheckArgs {
  files: string[];
  json: boolean;
}

export interface ReportArgs {
  sessions: string;
  out: string;
  json: boolean;
}

export interface FindingsArgs {
  sessions: string;
  out: string;
  /** Exit 1 when a finding of at least this severity exists. */
  failOn: 'HIGH' | 'MEDIUM' | 'LOW' | null;
  /** File of accepted finding ids; undefined means `.usertwinignore` when it exists. */
  ignore: string | undefined;
  /** Also write the findings as a JUnit XML report to this file. */
  junit: string | undefined;
  /** Also write the findings as a SARIF 2.1.0 log to this file. */
  sarif: string | undefined;
  /** Print each finding as a GitHub Actions annotation before the summary. */
  annotations: boolean;
  /** Append the findings as a Markdown section to this file (a GitHub job summary). */
  summary: string | undefined;
  json: boolean;
}

export interface DiffArgs {
  baseline: string;
  current: string;
  /** Completion-rate drop (0..1) tolerated before the diff counts as a regression. */
  tolerance: number;
  /** Ignore file of accepted finding ids, dropped from both reports before comparing; defaults to `.usertwinignore` when present. */
  ignore: string | undefined;
  /** Print new and worse findings, and a falling completion rate, as GitHub Actions annotations. */
  annotations: boolean;
  /** Append the diff as a Markdown section to this file (a GitHub job summary). */
  summary: string | undefined;
  /** Write the diff as a JUnit XML report to this file. */
  junit: string | undefined;
  /** Write the diff as a SARIF 2.1.0 log to this file. */
  sarif: string | undefined;
  json: boolean;
}

export interface IssuesArgs {
  repo: string;
  sessions: string;
  minSeverity: 'HIGH' | 'MEDIUM' | 'LOW';
  label: string;
  screenshotBaseUrl: string | undefined;
  /** File of accepted finding ids; undefined means `.usertwinignore` when it exists. */
  ignore: string | undefined;
  dryRun: boolean;
  json: boolean;
}

export type Parsed =
  | { command: 'help' }
  | { command: 'personas' }
  | { command: 'run'; args: RunArgs }
  | { command: 'compare'; args: CompareArgs }
  | { command: 'persona-new'; args: PersonaNewArgs }
  | { command: 'persona-check'; args: PersonaCheckArgs }
  | { command: 'replay'; args: ReplayArgs }
  | { command: 'report'; args: ReportArgs }
  | { command: 'findings'; args: FindingsArgs }
  | { command: 'diff'; args: DiffArgs }
  | { command: 'issues'; args: IssuesArgs };

function positiveInt(name: string, raw: string): number {
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1) throw new ConfigError(`${name} must be a positive integer, got "${raw}"`);
  return n;
}

function parseReplay(rest: readonly string[]): Parsed {
  let parsed;
  try {
    parsed = parseArgs({
      args: [...rest],
      allowPositionals: true,
      options: {
        sessions: { type: 'string', default: '.usertwin/sessions' },
        url: { type: 'string' },
        out: { type: 'string', default: '.usertwin/replays' },
        headed: { type: 'boolean', default: false },
        browser: { type: 'string' },
        'storage-state': { type: 'string' },
        junit: { type: 'string' },
        summary: { type: 'string' },
        annotations: { type: 'boolean', default: false },
        json: { type: 'boolean', default: false },
      },
    });
  } catch (e) {
    throw new ConfigError(e instanceof Error ? e.message : String(e));
  }
  const [session, ...extra] = parsed.positionals;
  if (!session) throw new ConfigError('replay needs a session id or a path to a session .json file.');
  if (extra.length > 0) throw new ConfigError(`replay takes one session, got ${String(parsed.positionals.length)}.`);
  if (parsed.values.annotations && parsed.values.json) throw new ConfigError('--annotations and --json cannot be combined.');
  const { url } = parsed.values;
  if (url !== undefined && !/^https?:\/\//.test(url)) throw new ConfigError('--url must be an http:// or https:// address.');
  return {
    command: 'replay',
    args: {
      session,
      sessions: parsed.values.sessions,
      out: parsed.values.out,
      baseUrl: url,
      headed: parsed.values.headed,
      browser: parsed.values.browser === undefined ? undefined : parseBrowserName(parsed.values.browser),
      storageState: parsed.values['storage-state'],
      junit: optionalString(parsed.values.junit),
      summary: optionalString(parsed.values.summary),
      annotations: parsed.values.annotations,
      json: parsed.values.json,
    },
  };
}

function strictParse(args: readonly string[], options: NonNullable<ParseArgsConfig['options']>): { values: Record<string, string | boolean | (string | boolean)[] | undefined>; positionals: string[] } {
  try {
    const { values, positionals } = parseArgs({ args: [...args], allowPositionals: true, options });
    return { values, positionals };
  } catch (e) {
    throw new ConfigError(e instanceof Error ? e.message : String(e));
  }
}

function optionalString(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined;
}

function parseFindings(rest: readonly string[]): Parsed {
  const { values, positionals } = strictParse(rest, {
    sessions: { type: 'string', default: '.usertwin/sessions' },
    out: { type: 'string', default: '.usertwin/findings.json' },
    'fail-on': { type: 'string' },
    ignore: { type: 'string' },
    junit: { type: 'string' },
    sarif: { type: 'string' },
    annotations: { type: 'boolean', default: false },
    summary: { type: 'string' },
    json: { type: 'boolean', default: false },
  });
  if (values.annotations === true && values.json === true) throw new ConfigError('--annotations and --json cannot be combined.');
  if (positionals.length > 0) throw new ConfigError('findings takes no positional arguments; use --sessions <dir>.');
  let failOn: FindingsArgs['failOn'] = null;
  if (values['fail-on'] !== undefined) {
    const severity = String(values['fail-on']).toUpperCase();
    if (severity !== 'HIGH' && severity !== 'MEDIUM' && severity !== 'LOW') throw new ConfigError(`--fail-on must be HIGH, MEDIUM or LOW, got "${String(values['fail-on'])}"`);
    failOn = severity;
  }
  return { command: 'findings', args: { sessions: String(values.sessions), out: String(values.out), failOn, ignore: optionalString(values.ignore), junit: optionalString(values.junit), sarif: optionalString(values.sarif), annotations: values.annotations === true, summary: optionalString(values.summary), json: values.json === true } };
}

function parseIssues(rest: readonly string[]): Parsed {
  const { values, positionals } = strictParse(rest, {
    repo: { type: 'string' },
    sessions: { type: 'string', default: '.usertwin/sessions' },
    'min-severity': { type: 'string', default: 'MEDIUM' },
    label: { type: 'string', default: 'usertwin' },
    'screenshot-base-url': { type: 'string' },
    ignore: { type: 'string' },
    'dry-run': { type: 'boolean', default: false },
    json: { type: 'boolean', default: false },
  });
  if (positionals.length > 0) throw new ConfigError('issues takes no positional arguments; use --repo <owner/name>.');
  const repo = typeof values.repo === 'string' ? values.repo : '';
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new ConfigError('issues needs --repo <owner/name>.');
  const severity = String(values['min-severity']).toUpperCase();
  if (severity !== 'HIGH' && severity !== 'MEDIUM' && severity !== 'LOW') throw new ConfigError(`--min-severity must be HIGH, MEDIUM or LOW, got "${String(values['min-severity'])}"`);
  const base = values['screenshot-base-url'];
  if (base !== undefined && (typeof base !== 'string' || !/^https?:\/\//.test(base))) throw new ConfigError('--screenshot-base-url must be an http:// or https:// address.');
  const label = String(values.label).trim();
  if (label === '') throw new ConfigError('--label must not be empty.');
  return {
    command: 'issues',
    args: { repo, sessions: String(values.sessions), minSeverity: severity, label, screenshotBaseUrl: base, ignore: optionalString(values.ignore), dryRun: values['dry-run'] === true, json: values.json === true },
  };
}

function parsePersona(rest: readonly string[]): Parsed {
  const [sub, ...tail] = rest;
  if (sub === 'check') {
    const { values, positionals } = strictParse(tail, { json: { type: 'boolean', default: false } });
    if (positionals.length === 0) throw new ConfigError('persona check needs at least one persona .json file.');
    return { command: 'persona-check', args: { files: positionals, json: values.json === true } };
  }
  if (sub !== 'new') throw new ConfigError('Usage: usertwin persona new "<description>" | usertwin persona check <file>...');
  const { values, positionals } = strictParse(tail, {
    id: { type: 'string' },
    out: { type: 'string' },
    model: { type: 'string' },
    'base-url': { type: 'string' },
    json: { type: 'boolean', default: false },
  });
  const [description, ...extra] = positionals;
  if (!description?.trim()) throw new ConfigError('persona new needs a description, e.g. usertwin persona new "a retired teacher on a tablet".');
  if (extra.length > 0) throw new ConfigError('persona new takes one description; put it in quotes.');
  const overrides: PersonaNewArgs['overrides'] = {};
  if (typeof values.model === 'string') overrides.model = values.model;
  if (typeof values['base-url'] === 'string') overrides.baseUrl = values['base-url'];
  return {
    command: 'persona-new',
    args: {
      description: description.trim(),
      id: typeof values.id === 'string' ? values.id : undefined,
      out: typeof values.out === 'string' ? values.out : undefined,
      json: values.json === true,
      overrides,
    },
  };
}

function parseReport(rest: readonly string[]): Parsed {
  const { values, positionals } = strictParse(rest, {
    sessions: { type: 'string', default: '.usertwin/sessions' },
    out: { type: 'string', default: '.usertwin/report.html' },
    json: { type: 'boolean', default: false },
  });
  if (positionals.length > 0) throw new ConfigError('report takes no positional arguments; use --sessions <dir>.');
  return { command: 'report', args: { sessions: String(values.sessions), out: String(values.out), json: values.json === true } };
}

function parseDiff(rest: readonly string[]): Parsed {
  const { values, positionals } = strictParse(rest, {
    tolerance: { type: 'string', default: '0' },
    ignore: { type: 'string' },
    annotations: { type: 'boolean', default: false },
    summary: { type: 'string' },
    junit: { type: 'string' },
    sarif: { type: 'string' },
    json: { type: 'boolean', default: false },
  });
  const [baseline, current, ...extra] = positionals;
  if (!baseline || !current || extra.length > 0) throw new ConfigError('diff needs exactly two files: usertwin diff <baseline.json> <current.json>');
  if (values.annotations === true && values.json === true) throw new ConfigError('--annotations and --json cannot be combined.');
  const tolerance = Number(values.tolerance);
  if (!Number.isFinite(tolerance) || tolerance < 0 || tolerance > 1) throw new ConfigError(`--tolerance must be a number from 0 to 1, got "${String(values.tolerance)}"`);
  return { command: 'diff', args: { baseline, current, tolerance, ignore: optionalString(values.ignore), annotations: values.annotations === true, summary: optionalString(values.summary), junit: optionalString(values.junit), sarif: optionalString(values.sarif), json: values.json === true } };
}

/** Parse argv (without the node and script entries). Throws ConfigError for anything the user can fix. */
export function parseCli(argv: readonly string[]): Parsed {
  const [command, ...rest] = argv;
  if (command === undefined || command === 'help' || command === '--help' || command === '-h') return { command: 'help' };
  if (command === 'personas') return { command: 'personas' };
  if (command === 'persona') return parsePersona(rest);
  if (command === 'replay') return parseReplay(rest);
  if (command === 'report') return parseReport(rest);
  if (command === 'findings') return parseFindings(rest);
  if (command === 'diff') return parseDiff(rest);
  if (command === 'issues') return parseIssues(rest);
  if (command === 'compare') return parseCompare(rest);
  if (command !== 'run') throw new ConfigError(`Unknown command "${command}". Run: usertwin help`);

  const { urls, args } = parseRunLike(rest, 1, '.usertwin/sessions');
  return { command: 'run', args: { url: urls[0] ?? '', ...args } };
}

function parseCompare(rest: readonly string[]): Parsed {
  const { urls, args, failIfWorse } = parseRunLike(rest, 2, '.usertwin/compare');
  const [urlA, urlB] = urls;
  return { command: 'compare', args: { urlA: urlA ?? '', urlB: urlB ?? '', failIfWorse, ...args } };
}

/** The options `run` and `compare` share. `urls` are the start URLs, `count` of them. */
function parseRunLike(rest: readonly string[], count: 1 | 2, defaultOut: string): { urls: string[]; args: Omit<RunArgs, 'url'>; failIfWorse: boolean } {
  const reports = count === 1; // `compare` alone has the `--fail-if-worse` gate
  let parsed;
  try {
    parsed = parseArgs({
      args: [...rest],
      allowPositionals: true,
      options: {
        task: { type: 'string', multiple: true },
        personas: { type: 'string', default: 'novice' },
        persona: { type: 'string' },
        'persona-file': { type: 'string', multiple: true },
        runs: { type: 'string', default: '1' },
        out: { type: 'string', default: defaultOut },
        'max-steps': { type: 'string' },
        'max-sessions': { type: 'string' },
        model: { type: 'string' },
        'base-url': { type: 'string' },
        headed: { type: 'boolean', default: false },
        browser: { type: 'string' },
        'max-tokens': { type: 'string' },
        'storage-state': { type: 'string' },
        concurrency: { type: 'string', default: '1' },
        'dry-run': { type: 'boolean', default: false },
        json: { type: 'boolean', default: false },
        summary: { type: 'string' },
        junit: { type: 'string' as const },
        ...(reports ? {} : { 'fail-if-worse': { type: 'boolean' as const, default: false } }),
      },
    });
  } catch (e) {
    throw new ConfigError(e instanceof Error ? e.message : String(e));
  }
  const { values, positionals } = parsed;
  const junit = optionalString('junit' in values ? values.junit : undefined);
  const summary = optionalString(values.summary);
  if (values['dry-run'] && (junit !== undefined || summary !== undefined)) {
    throw new ConfigError('--junit and --summary report recorded sessions; a --dry-run records none.');
  }
  if (positionals.length !== count) {
    throw new ConfigError(count === 1 ? 'A start URL (http:// or https://) is required.' : 'compare needs exactly two start URLs: usertwin compare <urlA> <urlB> --task "...".');
  }
  const urls = positionals;
  if (urls.some((u) => !/^https?:\/\//.test(u))) throw new ConfigError(count === 1 ? 'A start URL (http:// or https://) is required.' : 'Both start URLs must be http:// or https:// addresses.');
  const tasks = (values.task ?? []).map((t) => t.trim());
  if (tasks.length === 0 || tasks.some((t) => t === '')) {
    throw new ConfigError('--task is required and must not be empty, e.g. --task "sign up for a free account".');
  }
  const overrides: RunArgs['overrides'] = {};
  if (values['max-steps'] !== undefined) overrides.maxSteps = values['max-steps'];
  if (values['max-sessions'] !== undefined) overrides.maxSessions = values['max-sessions'];
  if (values.model !== undefined) overrides.model = values.model;
  if (values['base-url'] !== undefined) overrides.baseUrl = values['base-url'];
  const custom = (values['persona-file'] ?? []).flatMap((file) => loadPersonaFile(file));
  const chosen = values.persona ?? values.personas;
  // With custom personas and no explicit choice, the custom personas are the panel.
  const explicit = values.persona !== undefined || rest.some((a) => a === '--personas' || a.startsWith('--personas='));
  const personas = custom.length > 0 && !explicit ? custom : parsePersonaList(chosen, custom);
  return {
    urls,
    failIfWorse: 'fail-if-worse' in values && values['fail-if-worse'] === true,
    args: {
      tasks,
      personas,
      runs: positiveInt('--runs', values.runs),
      out: values.out,
      headed: values.headed,
      browser: values.browser === undefined ? undefined : parseBrowserName(values.browser),
      json: values.json,
      concurrency: positiveInt('--concurrency', values.concurrency),
      maxTokens: values['max-tokens'] === undefined ? undefined : positiveInt('--max-tokens', values['max-tokens']),
      storageState: values['storage-state'],
      dryRun: values['dry-run'],
      junit,
      summary,
      overrides,
    },
  };
}
