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
  const llm = (deps.llm ?? createLlm)(config);
  const { plan, skipped } = planSessions(args.personas, args.runs, config.maxSessions);
  const progress = deps.onProgress ?? (() => undefined);
  if (skipped > 0) progress(`--max-sessions ${String(config.maxSessions)} reached: skipping ${String(skipped)} planned session(s)`);

  const sessionsDir = resolve(args.out);
  const browser = await (deps.launch ?? launchChromium)({ headless: !args.headed });
  const sessions: SessionSummary[] = [];
  try {
    for (const [i, { persona }] of plan.entries()) {
      const label = `[${String(i + 1)}/${String(plan.length)}] ${persona.id}`;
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
        progress(`${label} ${status} after ${String(trajectory.steps.length)} steps`);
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
    exitCode: completed === sessions.length && sessions.length > 0 ? 0 : 1,
  };
}

/** Human-readable summary, one line per session. */
export function formatSummary(summary: RunSummary): string[] {
  const { sessions } = summary;
  const gaveUp = sessions.filter((s) => s.status === 'gave_up' || s.status === 'budget').length;
  const errors = sessions.filter((s) => s.status === 'agent_error').length;
  const median = medianOf(sessions.map((s) => s.steps));
  const lines = [
    `${String(sessions.length)} sessions · ${String(summary.completed)} completed · ${String(gaveUp)} gave up${errors ? ` · ${String(errors)} agent errors` : ''} · median ${String(median)} steps`,
  ];
  for (const s of sessions) {
    const signals = Object.entries(s.signals)
      .map(([kind, n]) => `${kind} x${String(n)}`)
      .join(', ');
    lines.push(`  ${s.id.padEnd(22)} ${s.status.padEnd(11)} ${String(s.steps).padStart(2)} steps${signals ? `  ${signals}` : ''}${s.endReason ? `  (${s.endReason})` : ''}`);
  }
  lines.push(`Sessions: ${summary.sessionsDir}`);
  return lines;
}

function medianOf(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? (sorted[mid] ?? 0) : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
}
