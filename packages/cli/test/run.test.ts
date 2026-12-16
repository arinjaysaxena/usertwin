import { describe, expect, it } from 'vitest';
import { ConfigError, getPersona } from '@usertwin/core';
import { formatSummary, planSessions, runSessions, type RunArgs, type RunSummary } from '../src/index.js';

const personas = [getPersona('novice'), getPersona('skimmer')];

describe('planSessions', () => {
  it('expands personas x runs in persona order', () => {
    const { plan, skipped } = planSessions(personas, 2, 10);
    expect(plan.map((p) => `${p.persona.id}#${String(p.run)}`)).toEqual(['novice#1', 'novice#2', 'skimmer#1', 'skimmer#2']);
    expect(skipped).toBe(0);
  });

  it('caps the plan at max-sessions and reports what was skipped', () => {
    const { plan, skipped } = planSessions(personas, 3, 4);
    expect(plan).toHaveLength(4);
    expect(skipped).toBe(2);
  });
});

describe('formatSummary', () => {
  const summary: RunSummary = {
    url: 'http://x.test',
    task: 't',
    tasks: ['t'],
    sessionsDir: '/tmp/s',
    completed: 1,
    estimate: { sessions: 3, maxSteps: 20, inputTokens: 0, outputTokens: 0, cost: undefined },
    tokensUsed: 1200,
    skippedForBudget: 0,
    skippedTasks: 0,
    dryRun: false,
    exitCode: 1,
    sessions: [
      { id: 'novice-aaa', task: 't', journey: undefined, persona: 'novice', status: 'done', steps: 4, endReason: 'Order placed', signals: {} },
      { id: 'skimmer-bbb', task: 't', journey: undefined, persona: 'skimmer', status: 'gave_up', steps: 8, endReason: 'button does nothing', signals: { dead_click: 3, give_up: 1 } },
      { id: 'novice-ccc', task: 't', journey: undefined, persona: 'novice', status: 'agent_error', steps: 0, endReason: undefined, signals: {} },
    ],
  };

  it('headlines completion, give-ups, agent errors and the median step count', () => {
    const lines = formatSummary(summary);
    expect(lines[0]).toBe('3 sessions · 1 completed · 1 gave up · 1 agent errors · median 4 steps');
    expect(lines.at(-1)).toBe('Sessions: /tmp/s');
    expect(lines.at(-2)).toBe('Model use: ~1k tokens (estimated)');
  });

  it('lists signal counts and the end reason per session', () => {
    const text = formatSummary(summary).join('\n');
    expect(text).toContain('dead_click x3, give_up x1');
    expect(text).toContain('(button does nothing)');
  });

  it('omits the agent-error clause when there were none', () => {
    const ok = { ...summary, sessions: summary.sessions.slice(0, 2) };
    expect(formatSummary(ok)[0]).toBe('2 sessions · 1 completed · 1 gave up · median 6 steps');
  });
});

describe('runSessions with --storage-state', () => {
  it('fails with a ConfigError before launching a browser when the file is unreadable', async () => {
    const args: RunArgs = {
      url: 'http://x.test',
      tasks: ['t'],
      personas: [getPersona('novice')],
      runs: 1,
      out: '.usertwin-test-unused',
      headed: false,
      browser: undefined,
      json: false,
      concurrency: 1,
      maxTokens: undefined,
      storageState: '/nonexistent/auth-state.json',
      dryRun: false,
      junit: undefined,
      summary: undefined,
      overrides: {},
    };
    const launch = (): never => {
      throw new Error('the browser must not be launched');
    };
    await expect(runSessions(args, {}, { launch })).rejects.toThrow(ConfigError);
    await expect(runSessions(args, {}, { launch })).rejects.toThrow(/auth-state\.json/);
  });
});
