import { resolve } from 'node:path';
import type { Browser } from 'playwright';
import {
  SessionRecorder,
  countSignals,
  loadConfig,
  newSessionId,
  createLlm,
  launchChromium,
  openPersonaSession,
  runSession,
  type Config,
  type Env,
  type Llm,
  type Persona,
  type SessionStatus,
  type SignalKind,
} from '@usertwin/core';
import type { RunArgs } from './args.js';
import { estimateRun, formatEstimate, formatTokens, meterLlm, priceFromEnv, type Estimate } from './budget.js';

export interface SessionSummary {
  id: string;
  persona: string;
  status: Exclude<SessionStatus, 'running'>;
  steps: number;
  endReason: string | undefined;
  signals: Partial<Record<SignalKind, number>>;
}

export interface RunSummary {
  url: string;
  task: string;
  sessionsDir: string;
  sessions: SessionSummary[];
  completed: number;
  /** Pre-run worst-case estimate. */
  estimate: Estimate;
  /** Estimated tokens actually sent and received; zero for a dry run. */
  tokensUsed: number;
  /** Sessions not started because --max-tokens was reached. */
  skippedForBudget: number;
  dryRun: boolean;
  /** Process exit code: 0 all completed, 1 otherwise. */
  exitCode: 0 | 1;
}

export interface RunDeps {
  /** Replace the model, e.g. with a scripted one in tests. */
  llm?: (config: Config) => Llm;
  launch?: (options: { headless: boolean }) => Promise<Browser>;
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

  const perPersona = args.personas.map((p) => plan.filter((x) => x.persona.id === p.id).length);
  const estimate = estimateRun(args.personas, perPersona, config.maxSteps, prices);
  progress(formatEstimate(estimate));
  const sessionsDir = resolve(args.out);
  if (args.dryRun) {
    progress('Dry run: no browser launched, no model called.');
    return { url: args.url, task: args.task, sessionsDir, sessions: [], completed: 0, estimate, tokensUsed: 0, skippedForBudget: 0, dryRun: true, exitCode: 0 };
  }
  const meter = meterLlm((deps.llm ?? createLlm)(config));
  const llm = meter.llm;
  let skippedForBudget = 0;
  const browser = await (deps.launch ?? launchChromium)({ headless: !args.headed });
  const sessions: SessionSummary[] = [];
  try {
    for (const [i, { persona }] of plan.entries()) {
      const label = `[${String(i + 1)}/${String(plan.length)}] ${persona.id}`;
      if (args.maxTokens !== undefined && meter.usage().total >= args.maxTokens) {
        skippedForBudget = plan.length - i;
        progress(`--max-tokens ${formatTokens(args.maxTokens)} reached (~${formatTokens(meter.usage().total)} used): skipping ${String(skippedForBudget)} session(s)`);
        break;
      }
      const startedAt = Date.now();
      progress(`${label} starting`);
      const env2 = await openPersonaSession(browser, persona);
      try {
        const recorder = await SessionRecorder.start(sessionsDir, {
          task: args.task,
          startUrl: args.url,
          persona: persona.id,
          id: newSessionId(persona.id),
        });
        const { trajectory, signals } = await runSession({
          page: env2.page,
          llm,
          persona,
          task: args.task,
          startUrl: args.url,
          recorder,
          maxSteps: config.maxSteps,
        });
        const status = trajectory.status === 'running' ? 'agent_error' : trajectory.status;
        sessions.push({
          id: trajectory.id,
          persona: persona.id,
          status,
          steps: trajectory.steps.length,
          endReason: trajectory.endReason,
          signals: countSignals(signals),
        });
        progress(`${label} ${status} after ${String(trajectory.steps.length)} steps in ${((Date.now() - startedAt) / 1000).toFixed(1)}s`);
      } finally {
        await env2.close();
      }
    }
  } finally {
    await browser.close();
  }
  const completed = sessions.filter((s) => s.status === 'done').length;
  return {
    url: args.url,
    task: args.task,
    sessionsDir,
    sessions,
    completed,
    estimate,
    tokensUsed: meter.usage().total,
    skippedForBudget,
    dryRun: false,
    exitCode: completed === sessions.length && sessions.length > 0 && skippedForBudget === 0 ? 0 : 1,
  };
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
    lines.push(`  ${s.id.padEnd(22)} ${s.status.padEnd(11)} ${String(s.steps).padStart(2)} steps${signals ? `  ${signals}` : ''}${s.endReason ? `  (${s.endReason})` : ''}`);
  }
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
