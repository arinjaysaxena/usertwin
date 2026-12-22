import { appendFile, mkdir, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import type { Browser } from 'playwright';
import {
  ConfigError,
  SessionRecorder,
  getPersona,
  launchBrowser,
  type BrowserName,
  loadTrajectory,
  loadStorageState,
  openPersonaSession,
  replaySession,
  type ReplayResult,
} from '@usertwin/core';
import type { ReplayArgs } from './args.js';
import { replayToAnnotations, replayToJunit } from './junit.js';
import { replayToMarkdown } from './summary.js';

export interface ReplayDeps {
  launch?: (options: { headless: boolean; browser?: BrowserName }) => Promise<Browser>;
  onProgress?: (line: string) => void;
}

export interface ReplaySummary {
  source: string;
  replayId: string;
  baseUrl: string | undefined;
  reproduced: boolean;
  steps: number;
  matched: number;
  divergedAt: number | undefined;
  reason: string | undefined;
  outDir: string;
  /** The JUnit XML report, when `--junit` asked for one. */
  junit: string | null;
  /** The Markdown summary file appended to, when `--summary` asked for one. */
  summaryFile: string | null;
  /** GitHub Actions annotation commands, one when the replay diverged and `--annotations` asked for them. */
  annotations: string[];
  /** Process exit code: 0 reproduced, 1 diverged. */
  exitCode: 0 | 1;
}

/** `usertwin replay x.json` reads that file; `usertwin replay x` reads `<sessions>/x.json`. */
export function resolveSessionFile(session: string, sessionsDir: string): string {
  if (session.endsWith('.json')) return resolve(session);
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(session)) throw new ConfigError(`"${session}" is not a session id or a .json file.`);
  return resolve(sessionsDir, `${session}.json`);
}

export async function replayRecorded(args: ReplayArgs, deps: ReplayDeps = {}): Promise<ReplaySummary> {
  const file = resolveSessionFile(args.session, args.sessions);
  const source = await loadTrajectory(file);
  if (source.journey && source.journey.position > 1) {
    throw new ConfigError(
      `${source.id} is task ${String(source.journey.position)} of ${String(source.journey.of)} in journey ${source.journey.id} and starts from state its earlier tasks created; ` +
        'replay the first task of the journey instead.',
    );
  }
  const persona = getPersona(source.persona);
  const progress = deps.onProgress ?? (() => undefined);
  const outDir = resolve(args.out);
  const replayId = `${source.id}-replay`;
  progress(`replaying ${source.id} (${persona.id}, ${String(source.steps.length)} steps) without a model`);

  const storageState = args.storageState === undefined ? undefined : loadStorageState(args.storageState);
  const browser = await (deps.launch ?? launchBrowser)({ headless: !args.headed, ...(args.browser ? { browser: args.browser } : {}) });
  let result: ReplayResult;
  try {
    const env = await openPersonaSession(browser, persona, { storageState });
    try {
      const recorder = await SessionRecorder.start(outDir, { task: source.task, startUrl: source.startUrl, persona: persona.id, touch: persona.device.touch, id: replayId });
      result = await replaySession({ page: env.page, persona, source, recorder, ...(args.baseUrl ? { baseUrl: args.baseUrl } : {}) });
    } finally {
      await env.close();
    }
  } finally {
    await browser.close();
  }
  const summary: ReplaySummary = {
    source: join(dirname(file), basename(file)),
    replayId,
    baseUrl: args.baseUrl,
    reproduced: result.reproduced,
    steps: source.steps.length,
    matched: result.steps.filter((s) => s.stateMatch && s.resolved !== 'none').length,
    divergedAt: result.divergedAt,
    reason: result.reason,
    outDir,
    junit: null,
    summaryFile: null,
    annotations: [],
    exitCode: result.reproduced ? 0 : 1,
  };
  if (args.annotations) summary.annotations = replayToAnnotations(summary);
  if (args.junit !== undefined) {
    summary.junit = resolve(args.junit);
    await mkdir(dirname(summary.junit), { recursive: true });
    await writeFile(summary.junit, replayToJunit(summary));
  }
  if (args.summary !== undefined) {
    summary.summaryFile = resolve(args.summary);
    await mkdir(dirname(summary.summaryFile), { recursive: true });
    await appendFile(summary.summaryFile, replayToMarkdown(summary));
  }
  return summary;
}

export function formatReplay(summary: ReplaySummary): string[] {
  const where = summary.baseUrl ? ` against ${summary.baseUrl}` : '';
  const files = [
    ...(summary.junit === null ? [] : [`JUnit report: ${summary.junit}`]),
    ...(summary.summaryFile === null ? [] : [`Summary appended to: ${summary.summaryFile}`]),
    ...summary.annotations,
  ];
  if (summary.reproduced) {
    return [`Reproduced ${String(summary.steps)}/${String(summary.steps)} steps${where} without a model`, `Replay: ${summary.outDir}`, ...files];
  }
  return [
    `Diverged at step ${String(summary.divergedAt ?? 0)} after ${String(summary.matched)}/${String(summary.steps)} matching steps${where}`,
    `  ${summary.reason ?? 'unknown reason'}`,
    `Replay: ${summary.outDir}`,
    ...files,
  ];
}
