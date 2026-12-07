import { trajectorySchema, type Trajectory } from '@usertwin/core/schema';

export interface ReportData {
  sessions: Trajectory[];
  /** Sessions that failed validation, with the reason, so a bad file is shown rather than hidden. */
  rejected: { index: number; reason: string }[];
}

/** Validate the untrusted session list embedded in (or loaded into) the report. */
export function parseReportData(raw: unknown): ReportData {
  if (!Array.isArray(raw)) throw new Error('Report data must be an array of sessions');
  const sessions: Trajectory[] = [];
  const rejected: ReportData['rejected'] = [];
  raw.forEach((item: unknown, index) => {
    const result = trajectorySchema.safeParse(item);
    if (result.success) sessions.push(result.data);
    else rejected.push({ index, reason: result.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') });
  });
  return { sessions, rejected };
}

export interface SessionSummary {
  id: string;
  persona: string;
  status: Trajectory['status'];
  steps: number;
  completed: boolean;
  durationMs: number;
}

export function summarize(session: Trajectory): SessionSummary {
  const start = Date.parse(session.startedAt);
  const end = session.finishedAt === undefined ? NaN : Date.parse(session.finishedAt);
  return {
    id: session.id,
    persona: session.persona,
    status: session.status,
    steps: session.steps.length,
    completed: session.status === 'done',
    durationMs: Number.isNaN(start) || Number.isNaN(end) ? session.steps.reduce((sum, s) => sum + s.durationMs, 0) : Math.max(0, end - start),
  };
}

declare global {
  interface Window {
    __USERTWIN_DATA__?: unknown;
  }
}

/** The data the CLI embeds into the single-file report. */
export function loadEmbeddedData(win: Window = window): ReportData {
  return parseReportData(win.__USERTWIN_DATA__ ?? []);
}
