import { dirname, join, resolve } from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';
import {
  ConfigError,
  LlmError,
  TrajectoryError,
  authorPersona,
  createLlm,
  describePersona,
  listPersonas,
  loadConfig,
  loadPersonaFile,
  type Env,
  type Llm,
} from '@usertwin/core';
import { USAGE, parseCli } from './args.js';
import { diffToAnnotations } from './junit.js';
import { FindingsReportError, compareFindings, formatDiff, formatFindings, writeFindings } from './findings.js';
import { compareDesigns, formatCompare } from './compare.js';
import { formatIssues, exportIssues, type IssuesDeps } from './issues.js';
import { formatReport, writeReport } from './report.js';
import { formatReplay, replayRecorded } from './replay.js';
import { formatSummary, runSessions, writeRunReports, type RunDeps } from './run.js';

export interface CliIo {
  env?: Env;
  out?: (line: string) => void;
  err?: (line: string) => void;
  deps?: RunDeps & IssuesDeps;
}

/** The persona commands only need a model client, never a browser. */
async function personaNew(args: Extract<ReturnType<typeof parseCli>, { command: 'persona-new' }>['args'], env: Env, makeLlm: (config: ReturnType<typeof loadConfig>) => Llm): Promise<{ text: string; lines: string[] }> {
  const config = loadConfig(env, args.overrides);
  const persona = await authorPersona(makeLlm(config), args.description, args.id ? { id: args.id } : {});
  const text = `${JSON.stringify(persona, null, 2)}\n`;
  if (args.out) {
    const target = resolve(args.out);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, text, 'utf8');
    return { text, lines: [`Wrote ${args.out}`, describePersona(persona), `Use it: usertwin run <url> --task "..." --persona-file ${args.out}`] };
  }
  return { text, lines: [text.trimEnd()] };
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
    if (parsed.command === 'persona-new') {
      const made = await personaNew(parsed.args, io.env ?? process.env, io.deps?.llm ?? createLlm);
      if (parsed.args.json) out(made.text.trimEnd());
      else for (const line of made.lines) out(line);
      return 0;
    }
    if (parsed.command === 'persona-check') {
      const results = parsed.args.files.map((file) => {
        try {
          return { file, ok: true as const, personas: loadPersonaFile(file) };
        } catch (e) {
          return { file, ok: false as const, error: e instanceof Error ? e.message : String(e) };
        }
      });
      if (parsed.args.json) {
        out(JSON.stringify(results.map((r) => (r.ok ? { file: r.file, ok: true, personas: r.personas.map((p) => p.id) } : r)), null, 2));
      } else {
        for (const r of results) {
          if (r.ok) for (const p of r.personas) out(`ok ${r.file}: ${describePersona(p)}`);
          else err(`invalid ${r.error}`);
        }
      }
      return results.every((r) => r.ok) ? 0 : 2;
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
      return summary.exitCode;
    }
    if (parsed.command === 'issues') {
      const summary = await exportIssues(parsed.args, io.env ?? process.env, io.deps?.fetch ? { fetch: io.deps.fetch } : {});
      if (parsed.args.json) out(JSON.stringify(summary, null, 2));
      else for (const line of formatIssues(summary)) out(line);
      return 0;
    }
    if (parsed.command === 'diff') {
      const summary = await compareFindings(parsed.args);
      if (parsed.args.json) out(JSON.stringify(summary, null, 2));
      else {
        if (parsed.args.annotations) for (const line of diffToAnnotations(summary)) out(line);
        for (const line of formatDiff(summary)) out(line);
        if (summary.ignored > 0) out(`Ignored ${String(summary.ignored)} accepted finding(s)`);
        if (summary.unmatchedIgnores.length > 0) out(`Warning: ${String(summary.unmatchedIgnores.length)} ignore entr${summary.unmatchedIgnores.length === 1 ? 'y matches' : 'ies match'} no finding: ${summary.unmatchedIgnores.join(', ')}`);
        if (summary.junit !== null) out(`JUnit report: ${summary.junit}`);
        if (summary.sarif !== null) out(`SARIF log: ${summary.sarif}`);
        if (summary.summaryFile !== null) out(`Summary appended to: ${summary.summaryFile}`);
      }
      return summary.exitCode;
    }
    if (parsed.command === 'compare') {
      const { args } = parsed;
      const summary = await compareDesigns(args, io.env ?? process.env, {
        ...io.deps,
        onProgress:
          io.deps?.onProgress ??
          ((line) => {
            (args.json ? err : out)(line);
          }),
      });
      if (args.json) out(JSON.stringify({ ...summary, a: { ...summary.a, run: undefined }, b: { ...summary.b, run: undefined } }, null, 2));
      else for (const line of formatCompare(summary)) out(line);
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
    const files = await writeRunReports(summary, args);
    if (args.json) out(JSON.stringify({ ...summary, ...files }, null, 2));
    else {
      for (const line of formatSummary(summary)) out(line);
      if (files.junit !== null) out(`JUnit report: ${files.junit}`);
      if (files.summaryFile !== null) out(`Summary appended to: ${files.summaryFile}`);
    }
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
