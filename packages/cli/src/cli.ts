import { dirname, join } from 'node:path';
import { ConfigError, LlmError, TrajectoryError, listPersonas, type Env } from '@usertwin/core';
import { USAGE, parseCli } from './args.js';
import { FindingsReportError, compareFindings, formatDiff, formatFindings, writeFindings } from './findings.js';
import { formatReport, writeReport } from './report.js';
import { formatReplay, replayRecorded } from './replay.js';
import { formatSummary, runSessions, type RunDeps } from './run.js';

export interface CliIo {
  env?: Env;
  out?: (line: string) => void;
  err?: (line: string) => void;
  deps?: RunDeps;
}

/** Run the CLI and return the process exit code. Nothing here calls process.exit. */
export async function main(argv: readonly string[], io: CliIo = {}): Promise<number> {
  const out = io.out ?? console.log;
  const err = io.err ?? console.error;
  try {
    const parsed = parseCli(argv);
    if (parsed.command === 'help') {
      out(USAGE);
      return 0;
    }
    if (parsed.command === 'personas') {
      for (const p of listPersonas()) out(`${p.id.padEnd(17)} ${p.name} - ${p.description}`);
      return 0;
    }
    if (parsed.command === 'replay') {
      const { args } = parsed;
      const summary = await replayRecorded(args, {
        ...(io.deps?.launch ? { launch: io.deps.launch } : {}),
        onProgress:
          io.deps?.onProgress ??
          ((line) => {
            (args.json ? err : out)(line);
          }),
      });
      if (args.json) out(JSON.stringify(summary, null, 2));
      else for (const line of formatReplay(summary)) out(line);
      return summary.exitCode;
    }
    if (parsed.command === 'report') {
      const summary = await writeReport(parsed.args);
      if (parsed.args.json) out(JSON.stringify(summary, null, 2));
      else for (const line of formatReport(summary)) out(line);
      return 0;
    }
    if (parsed.command === 'findings') {
      const summary = await writeFindings(parsed.args);
      if (parsed.args.json) out(JSON.stringify(summary, null, 2));
      else for (const line of formatFindings(summary)) out(line);
      return 0;
    }
    if (parsed.command === 'diff') {
      const summary = await compareFindings(parsed.args);
      if (parsed.args.json) out(JSON.stringify(summary, null, 2));
      else for (const line of formatDiff(summary)) out(line);
      return summary.exitCode;
    }
    const { args } = parsed;
    // With --json, stdout carries only the JSON document, so progress goes to stderr.
    const progressSink = (line: string): void => {
      (args.json ? err : out)(line);
    };
    const summary = await runSessions(args, io.env ?? process.env, {
      ...io.deps,
      onProgress: io.deps?.onProgress ?? progressSink,
    });
    if (args.json) out(JSON.stringify(summary, null, 2));
    else for (const line of formatSummary(summary)) out(line);
    if (!summary.dryRun && summary.sessions.length > 0) {
      // The report is a convenience: a missing viewer build must not change the run's exit code.
      try {
        const report = await writeReport({ sessions: summary.sessionsDir, out: join(dirname(summary.sessionsDir), 'report.html'), json: false });
        if (!args.json) for (const line of formatReport(report)) out(line);
      } catch (e) {
        err(`usertwin: report not written: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    return summary.exitCode;
  } catch (e) {
    if (e instanceof ConfigError || e instanceof FindingsReportError || e instanceof TrajectoryError) {
      err(`usertwin: ${e.message}`);
      return 2;
    }
    err(`usertwin: ${e instanceof LlmError ? `model error: ${e.message}` : e instanceof Error ? e.message : String(e)}`);
    return 2;
  }
}
