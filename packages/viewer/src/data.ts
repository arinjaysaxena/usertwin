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
    /** Screenshots inlined by the CLI, keyed by the path recorded in the step. */
    __USERTWIN_ASSETS__?: Record<string, string>;
  }
}

/** Where a step's screenshot can be loaded from: an inlined data URL, else the sessions folder. */
export function screenshotSrc(path: string, assets: Readonly<Record<string, string>> = {}, base = 'sessions'): string {
  const inline = assets[path];
  if (inline !== undefined) return inline;
  return `${base}/${path.split('/').map(encodeURIComponent).join('/')}`;
}

/** One-line description of an action, as shown in the step timeline. */
export function describeAction(step: Trajectory['steps'][number]): string {
  const a = step.action;
  const name = 'mark' in a ? step.marks.find((m) => m.mark === a.mark)?.name : undefined;
  const target = 'mark' in a ? (name !== undefined && name !== '' ? name : `mark ${String(a.mark)}`) : '';
  switch (a.action) {
    case 'click':
      return `click "${target}"`;
    case 'type':
      return `type "${a.text}" into "${target}"`;
    case 'select':
      return `select "${a.option}" in "${target}"`;
    case 'scroll':
      return `scroll ${a.direction} ${String(a.amount)}px`;
    case 'back':
      return 'go back';
    case 'wait':
      return 'wait';
    case 'done':
      return `finish: ${a.summary}`;
    case 'give_up':
      return `give up: ${a.reason}`;
  }
}

/** The data the CLI embeds into the single-file report. */
export function loadEmbeddedData(win: Window = window): ReportData {
  return parseReportData(win.__USERTWIN_DATA__ ?? []);
}
