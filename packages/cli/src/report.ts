import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { embedReport, loadSessions, screenshotPath, ConfigError } from '@usertwin/core';
import type { ReportArgs } from './args.js';

export interface ReportSummary {
  file: string;
  sessions: number;
  screenshots: number;
  bytes: number;
}

/** Where the single-file viewer lives: next to the bundled CLI, or in the workspace when running from source. */
async function viewerTemplatePath(): Promise<string> {
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [resolve(here, 'viewer.html'), resolve(here, '../../viewer/dist/index.html')];
  for (const candidate of candidates) {
    try {
      await access(candidate);
      return candidate;
    } catch {
      // try the next location
    }
  }
  throw new ConfigError('The report viewer is not built. Run: pnpm build');
}

/** Build one offline HTML report from every session in a directory, screenshots embedded. */
export async function writeReport(args: ReportArgs, template?: string): Promise<ReportSummary> {
  const sessionsDir = resolve(args.sessions);
  const sessions = await loadSessions(sessionsDir);
  if (sessions.length === 0) throw new ConfigError(`no sessions found in ${sessionsDir}. Run: usertwin run <url> --task "..."`);
  const html = template ?? (await readFile(await viewerTemplatePath(), 'utf8'));
  const assets: Record<string, string> = {};
  for (const session of sessions) {
    for (const step of session.steps) {
      if (step.screenshot in assets) continue;
      try {
        assets[step.screenshot] = `data:image/png;base64,${(await readFile(screenshotPath(sessionsDir, step))).toString('base64')}`;
      } catch {
        // A missing screenshot degrades that step to "no image" in the viewer instead of failing the whole report.
      }
    }
  }
  const out = embedReport(html, sessions, assets);
  const file = resolve(args.out);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, out);
  return { file, sessions: sessions.length, screenshots: Object.keys(assets).length, bytes: Buffer.byteLength(out) };
}

export function formatReport(summary: ReportSummary): string[] {
  return [`Report: ${summary.file} (${String(summary.sessions)} sessions, ${String(summary.screenshots)} screenshots, ${(summary.bytes / 1024 / 1024).toFixed(1)} MB)`];
}
