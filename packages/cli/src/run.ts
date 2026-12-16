import { appendFile, mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import type { Browser } from 'playwright';
import {
  countSignals,
  loadConfig,
  createLlm,
  launchBrowser,
  type BrowserName,
  loadStorageState,
  openPersonaSession,
  runJourney,
  type Config,
  type Env,
  type Llm,
  type Persona,
  type SessionStatus,
  type SignalKind,
} from '@usertwin/core';
import type { RunArgs } from './args.js';
import { runToJunit } from './junit.js';
import { runToMarkdown } from './summary.js';
import { estimateRun, formatEstimate, formatTokens, meterLlm, priceFromEnv, type Estimate } from './budget.js';

export interface SessionSummary {
  id: string;
  /** The task this session attempted. */
  task: string;
  /** Journey the session belongs to, when the run has several tasks. */
  journey: string | undefined;
  persona: string;
  status: Exclude<SessionStatus, 'running'>;
  steps: number;
  endReason: string | undefined;
  signals: Partial<Record<SignalKind, number>>;
}

export interface RunSummary {
  url: string;
  /** The tasks joined with " → "; `tasks` has them separately. */
  task: string;
  tasks: string[];
  sessionsDir: string;
  sessions: SessionSummary[];
  completed: number;
  /** Pre-run worst-case estimate. */
  estimate: Estimate;
  /** Estimated tokens actually sent and received; zero for a dry run. */
  tokensUsed: number;
  /** Sessions not started because --max-tokens was reached. */
  skippedForBudget: number;
  /** Tasks of a journey that never ran because an earlier task failed or --max-tokens was reached. */
  skippedTasks: number;
  dryRun: boolean;
  /** Process exit code: 0 all completed, 1 otherwise. */
  exitCode: 0 | 1;
}

export interface RunDeps {
  /** Replace the model, e.g. with a scripted one in tests. */
  llm?: (config: Config) => Llm;
  launch?: (options: { headless: boolean; browser?: BrowserName }) => Promise<Browser>;
  onProgress?: (line: string) => void;
}

export interface Plan {
  persona: Persona;
  run: number;
}

/** Persona x run combinations, capped by --max-sessions. */
export function planSessions(personas: readonly Persona[], runs: number, maxSessions: number): { plan: Plan[]; skipped: number } {
  const all = personas.flatMap((persona) => Array.from({ length: runs }, (_, run) => ({ persona, run: run + 1 })));
  return { plan: all.slice(0, maxSessions), skipped: Math.max(0, all.length - maxSessions) };
}

export async function runSessions(args: RunArgs, env: Env, deps: RunDeps = {}): Promise<RunSummary> {
  const config = loadConfig(env, args.overrides);
  const prices = priceFromEnv(env);
  const { plan, skipped } = planSessions(args.personas, args.runs, config.maxSessions);
  const progress = deps.onProgress ?? (() => undefined);
  if (skipped > 0) progress(`--max-sessions ${String(config.maxSessions)} reached: skipping ${String(skipped)} planned session(s)`);

  // Every task of a journey is a model-driven session, so the estimate scales with the chain.
  const perPersona = args.personas.map((p) => plan.filter((x) => x.persona.id === p.id).length * args.tasks.length);
  const estimate = estimateRun(args.personas, perPersona, config.maxSteps, prices);
  progress(formatEstimate(estimate));
  const sessionsDir = resolve(args.out);
  const task = args.tasks.join(' → ');
  if (args.dryRun) {
    progress('Dry run: no browser launched, no model called.');
    return { url: args.url, task, tasks: args.tasks, sessionsDir, sessions: [], completed: 0, estimate, tokensUsed: 0, skippedForBudget: 0, skippedTasks: 0, dryRun: true, exitCode: 0 };
  }
  const storageState = args.storageState === undefined ? undefined : loadStorageState(args.storageState);
  const meter = meterLlm((deps.llm ?? createLlm)(config));
  const llm = meter.llm;
  let skippedForBudget = 0;
  let skippedTasks = 0;
  const overBudget = (): boolean => args.maxTokens !== undefined && meter.usage().total >= args.maxTokens;
  const browser = await (deps.launch ?? launchBrowser)({ headless: !args.headed, ...(args.browser ? { browser: args.browser } : {}) });
  const perPlan: SessionSummary[][] = plan.map(() => []);
  const total = plan.length;
  let next = 0;
  let failure: { error: unknown } | undefined;

  const runOne = async (i: number, persona: Persona): Promise<void> => {
    const label = `[${String(i + 1)}/${String(total)}] ${persona.id}`;
    const startedAt = Date.now();
    progress(`${label} starting`);
    const env2 = await openPersonaSession(browser, persona, { storageState });
    try {
      const journey = await runJourney({
        page: env2.page,
        llm,
        persona,
        tasks: args.tasks,
        startUrl: args.url,
        sessionsDir,
        maxSteps: config.maxSteps,
        // The first task always runs (checked at claim time); later ones respect the token budget.
        proceed: (index) => index === 0 || !overBudget(),
      });
      for (const [index, { trajectory, signals }] of journey.results.entries()) {
        const status = trajectory.status === 'running' ? 'agent_error' : trajectory.status;
        perPlan[i]?.push({
          id: trajectory.id,
          task: trajectory.task,
          journey: args.tasks.length > 1 ? journey.journeyId : undefined,
          persona: persona.id,
          status,
          steps: trajectory.steps.length,
          endReason: trajectory.endReason,
          signals: countSignals(signals),
        });
        const where = args.tasks.length > 1 ? ` task ${String(index + 1)}/${String(args.tasks.length)}` : '';
        progress(`${label}${where} ${status} after ${String(trajectory.steps.length)} steps`);
      }
      if (journey.skipped.length > 0) {
        skippedTasks += journey.skipped.length;
        progress(`${label} stopped: ${String(journey.skipped.length)} later task(s) not run`);
      }
      progress(`${label} finished in ${((Date.now() - startedAt) / 1000).toFixed(1)}s`);
    } finally {
      await env2.close();
    }
  };

  // Workers claim the next planned session synchronously, so no session is run twice. Each session
  // gets its own browser context; the token meter is shared, so --max-tokens holds across workers.
  const worker = async (): Promise<void> => {
    while (failure === undefined && next < total) {
      if (overBudget()) {
        skippedForBudget = total - next;
        next = total;
        progress(`--max-tokens ${formatTokens(args.maxTokens ?? 0)} reached (~${formatTokens(meter.usage().total)} used): skipping ${String(skippedForBudget)} session(s)`);
        return;
      }
      const i = next++;
      const entry = plan[i];
      if (!entry) return;
      try {
        await runOne(i, entry.persona);
      } catch (error) {
        failure ??= { error };
      }
    }
  };

  try {
    const workers = Math.min(args.concurrency, Math.max(total, 1));
    await Promise.all(Array.from({ length: workers }, () => worker()));
  } finally {
    await browser.close();
  }
  if (failure) throw failure.error;
  const sessions = perPlan.flat();
  const completed = sessions.filter((s) => s.status === 'done').length;
  return {
    url: args.url,
    task,
    tasks: args.tasks,
    sessionsDir,
    sessions,
    completed,
    estimate,
    tokensUsed: meter.usage().total,
    skippedForBudget,
    skippedTasks,
    dryRun: false,
    exitCode: completed === sessions.length && sessions.length > 0 && skippedForBudget === 0 && skippedTasks === 0 ? 0 : 1,
  };
}

/** The files `run --junit` and `--summary` wrote, as absolute paths; null when not asked for. */
export interface RunReportFiles {
  junit: string | null;
  summaryFile: string | null;
}

/**
 * Write the CI reports a run asked for: a JUnit XML file (overwritten) and a Markdown section appended to a summary
 * file such as `$GITHUB_STEP_SUMMARY`. Parent directories are created. A dry run has nothing to report.
 */
export async function writeRunReports(summary: RunSummary, args: Pick<RunArgs, 'junit' | 'summary'>): Promise<RunReportFiles> {
  const files: RunReportFiles = { junit: null, summaryFile: null };
  if (summary.dryRun) return files;
  if (args.junit !== undefined) {
    files.junit = resolve(args.junit);
    await mkdir(dirname(files.junit), { recursive: true });
    await writeFile(files.junit, runToJunit(summary));
  }
  if (args.summary !== undefined) {
    files.summaryFile = resolve(args.summary);
    await mkdir(dirname(files.summaryFile), { recursive: true });
    await appendFile(files.summaryFile, runToMarkdown(summary));
  }
  return files;
}

/** Human-readable summary, one line per session. */
export function formatSummary(summary: RunSummary): string[] {
  const { sessions } = summary;
  const gaveUp = sessions.filter((s) => s.status === 'gave_up' || s.status === 'budget').length;
  const errors = sessions.filter((s) => s.status === 'agent_error').length;
  const median = medianOf(sessions.map((s) => s.steps));
  if (summary.dryRun) return [`Dry run: ${String(summary.estimate.sessions)} session(s) planned; nothing was executed.`];
  const lines = [
    `${String(sessions.length)} sessions · ${String(summary.completed)} completed · ${String(gaveUp)} gave up${errors ? ` · ${String(errors)} agent errors` : ''} · median ${String(median)} steps`,
  ];
  for (const s of sessions) {
    const signals = Object.entries(s.signals)
      .map(([kind, n]) => `${kind} x${String(n)}`)
      .join(', ');
    const task = s.journey ? `  [${s.task.length > 40 ? `${s.task.slice(0, 39)}…` : s.task}]` : '';
    lines.push(`  ${s.id.padEnd(22)} ${s.status.padEnd(11)} ${String(s.steps).padStart(2)} steps${task}${signals ? `  ${signals}` : ''}${s.endReason ? `  (${s.endReason})` : ''}`);
  }
  if (summary.skippedTasks > 0) lines.push(`${String(summary.skippedTasks)} journey task(s) did not run because an earlier task was not completed or --max-tokens was reached`);
  if (summary.skippedForBudget > 0) lines.push(`Stopped early: ${String(summary.skippedForBudget)} session(s) skipped by --max-tokens`);
  lines.push(`Model use: ~${formatTokens(summary.tokensUsed)} tokens (estimated)`);
  lines.push(`Sessions: ${summary.sessionsDir}`);
  return lines;
}

function medianOf(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? (sorted[mid] ?? 0) : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
}
