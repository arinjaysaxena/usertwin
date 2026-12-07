import { parseArgs } from 'node:util';
import { ConfigError, parsePersonaList, type Persona } from '@usertwin/core';

export const USAGE = `usertwin - send synthetic users through your web app and measure where they struggle

Usage:
  usertwin personas
  usertwin run <url> --task "<text>" [--personas novice,low-vision] [--runs 1]
                     [--out .usertwin/sessions] [--max-steps 25] [--max-sessions 30]
                     [--model <name>] [--base-url <url>] [--headed] [--json]

Env: USERTWIN_BASE_URL (default http://localhost:11434/v1), USERTWIN_MODEL, USERTWIN_API_KEY,
     USERTWIN_MAX_STEPS, USERTWIN_MAX_SESSIONS, USERTWIN_CHROMIUM_PATH

Exit codes: 0 every session completed the task, 1 at least one did not, 2 usage or runtime error`;

export interface RunArgs {
  url: string;
  task: string;
  personas: Persona[];
  runs: number;
  out: string;
  headed: boolean;
  json: boolean;
  overrides: { maxSteps?: string; maxSessions?: string; model?: string; baseUrl?: string };
}

export type Parsed = { command: 'help' } | { command: 'personas' } | { command: 'run'; args: RunArgs };

function positiveInt(name: string, raw: string): number {
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1) throw new ConfigError(`${name} must be a positive integer, got "${raw}"`);
  return n;
}

/** Parse argv (without the node and script entries). Throws ConfigError for anything the user can fix. */
export function parseCli(argv: readonly string[]): Parsed {
  const [command, ...rest] = argv;
  if (command === undefined || command === 'help' || command === '--help' || command === '-h') return { command: 'help' };
  if (command === 'personas') return { command: 'personas' };
  if (command !== 'run') throw new ConfigError(`Unknown command "${command}". Run: usertwin help`);

  let parsed;
  try {
    parsed = parseArgs({
      args: [...rest],
      allowPositionals: true,
      options: {
        task: { type: 'string' },
        personas: { type: 'string', default: 'novice' },
        persona: { type: 'string' },
        runs: { type: 'string', default: '1' },
        out: { type: 'string', default: '.usertwin/sessions' },
        'max-steps': { type: 'string' },
        'max-sessions': { type: 'string' },
        model: { type: 'string' },
        'base-url': { type: 'string' },
        headed: { type: 'boolean', default: false },
        json: { type: 'boolean', default: false },
      },
    });
  } catch (e) {
    throw new ConfigError(e instanceof Error ? e.message : String(e));
  }
  const { values, positionals } = parsed;
  const [url] = positionals;
  if (!url || !/^https?:\/\//.test(url)) throw new ConfigError('A start URL (http:// or https://) is required.');
  if (!values.task?.trim()) throw new ConfigError('--task is required, e.g. --task "sign up for a free account".');
  const overrides: RunArgs['overrides'] = {};
  if (values['max-steps'] !== undefined) overrides.maxSteps = values['max-steps'];
  if (values['max-sessions'] !== undefined) overrides.maxSessions = values['max-sessions'];
  if (values.model !== undefined) overrides.model = values.model;
  if (values['base-url'] !== undefined) overrides.baseUrl = values['base-url'];
  return {
    command: 'run',
    args: {
      url,
      task: values.task.trim(),
      personas: parsePersonaList(values.persona ?? values.personas),
      runs: positiveInt('--runs', values.runs),
      out: values.out,
      headed: values.headed,
      json: values.json,
      overrides,
    },
  };
}
