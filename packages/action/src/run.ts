import { existsSync } from 'node:fs';
import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { buildFindingsReport, diffFindings, loadSessions, type Env, type FindingsDiff, type FindingsReport } from '@usertwin/core';
import { loadFindingsReport, runSessions, type RunDeps, type RunSummary } from '@usertwin/cli';
import { postStickyComment, renderComment, type GithubTarget } from './comment.js';
import type { ActionInputs } from './inputs.js';

export interface ActionDeps extends RunDeps {
  fetch?: Parameters<typeof postStickyComment>[2];
  log?: (line: string) => void;
}

export interface ActionResult {
  /** 0 pass, 1 a new HIGH finding with fail-on-new-high on. */
  exitCode: 0 | 1;
  summary: RunSummary;
  report: FindingsReport;
  diff: FindingsDiff | undefined;
  comment: string;
  /** What happened to the pull-request comment. */
  commented: 'created' | 'updated' | 'skipped';
  findingsFile: string;
}

/** The pull request this workflow run belongs to, from the event payload GitHub provides. */
export async function pullRequestTarget(env: Env, inputs: Pick<ActionInputs, 'githubToken'>): Promise<GithubTarget | undefined> {
  const { GITHUB_REPOSITORY: repository, GITHUB_EVENT_PATH: eventPath } = env;
  if (!repository || !eventPath || !inputs.githubToken) return undefined;
  let payload: { pull_request?: { number?: number }; number?: number };
  try {
    payload = JSON.parse(await readFile(eventPath, 'utf8')) as typeof payload;
  } catch {
    return undefined;
  }
  const issueNumber = payload.pull_request?.number ?? (env.GITHUB_EVENT_NAME === 'pull_request' ? payload.number : undefined);
  if (issueNumber === undefined) return undefined;
  return { repository, issueNumber, token: inputs.githubToken, ...(env.GITHUB_API_URL ? { apiUrl: env.GITHUB_API_URL } : {}) };
}

/** Run the personas, compare with the baseline, comment on the pull request and decide the exit code. */
export async function runAction(inputs: ActionInputs, env: Env, deps: ActionDeps = {}): Promise<ActionResult> {
  const log = deps.log ?? ((line: string) => process.stdout.write(`${line}\n`));
  const outDir = resolve(inputs.out);
  const sessionsDir = join(outDir, 'sessions');
  const summary = await runSessions(
    {
      url: inputs.url,
      tasks: inputs.tasks,
      personas: inputs.personas,
      runs: inputs.runs,
      out: sessionsDir,
      headed: false,
      browser: inputs.browser,
      json: false,
      concurrency: inputs.concurrency,
      maxTokens: undefined,
      storageState: inputs.storageState,
      dryRun: false,
      junit: undefined,
      summary: undefined,
      overrides: {
        maxSteps: String(inputs.maxSteps),
        ...(inputs.model ? { model: inputs.model } : {}),
        ...(inputs.baseUrl ? { baseUrl: inputs.baseUrl } : {}),
      },
    },
    env,
    { ...(deps.llm ? { llm: deps.llm } : {}), ...(deps.launch ? { launch: deps.launch } : {}), onProgress: deps.onProgress ?? log },
  );
  const report = buildFindingsReport(await loadSessions(sessionsDir));
  await mkdir(outDir, { recursive: true });
  const findingsFile = join(outDir, 'findings.json');
  await writeFile(findingsFile, `${JSON.stringify(report, null, 2)}\n`);

  const baselinePath = resolve(inputs.baseline);
  // A missing baseline is normal on the first run; an unreadable or invalid one must not pass silently.
  const baseline = existsSync(baselinePath) ? await loadFindingsReport(baselinePath) : undefined;
  const diff = baseline ? diffFindings(baseline, report) : undefined;
  const comment = renderComment({ url: inputs.url, task: inputs.tasks.join(' → '), report, diff, baselinePath: inputs.baseline, failOnNewHigh: inputs.failOnNewHigh });

  let commented: ActionResult['commented'] = 'skipped';
  const target = await pullRequestTarget(env, inputs);
  if (target) {
    commented = await postStickyComment(target, comment, deps.fetch);
    log(`pull request comment ${commented}`);
  } else {
    log('not a pull request run, or no GitHub token: skipping the pull request comment');
  }

  if (env.GITHUB_STEP_SUMMARY) await appendFile(env.GITHUB_STEP_SUMMARY, `${comment}\n`);
  if (env.GITHUB_OUTPUT) {
    const lines = [
      `regression=${String(diff?.regression ?? false)}`,
      `new-high=${String(diff?.newHigh.length ?? 0)}`,
      `completed=${String(summary.completed)}`,
      `sessions=${String(summary.sessions.length)}`,
      `findings-file=${findingsFile}`,
    ];
    await appendFile(env.GITHUB_OUTPUT, `${lines.join('\n')}\n`);
  }
  const failed = inputs.failOnNewHigh && (diff?.newHigh.length ?? 0) > 0;
  if (failed) log(`::error::${String(diff?.newHigh.length)} new HIGH UX finding(s) compared with ${inputs.baseline}`);
  return { exitCode: failed ? 1 : 0, summary, report, diff, comment, commented, findingsFile };
}
