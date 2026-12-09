import { z } from 'zod';
import type { Trajectory } from '../trajectory/schema.js';
import { buildFindings, type Finding } from './finding.js';

export const FINDINGS_REPORT_VERSION = 1;

const fingerprintSchema = z.object({
  role: z.string(),
  name: z.string(),
  selector: z.string(),
  urlPattern: z.string(),
});

/** The part of a finding that a regression diff reads. Other fields are kept as they are. */
export const diffableFindingSchema = z
  .object({
    id: z.string().min(1),
    title: z.string(),
    severity: z.enum(['HIGH', 'MEDIUM', 'LOW']),
    score: z.number(),
    fingerprint: fingerprintSchema,
    signalKinds: z.array(z.string()),
    sessionsAffected: z.number().int().nonnegative(),
    sessionsTotal: z.number().int().nonnegative(),
    sessionsFailed: z.number().int().nonnegative(),
    personas: z.array(z.string()),
  })
  .passthrough();

/** What a regression diff reads of a finding; files may carry more (evidence, quotes), which is kept untouched. */
export type DiffableFinding = Pick<
  Finding,
  'id' | 'title' | 'severity' | 'score' | 'fingerprint' | 'signalKinds' | 'sessionsAffected' | 'sessionsTotal' | 'sessionsFailed' | 'personas'
>;

export const findingsReportSchema = z.object({
  version: z.literal(FINDINGS_REPORT_VERSION),
  sessions: z.object({
    total: z.number().int().nonnegative(),
    completed: z.number().int().nonnegative(),
  }),
  findings: z.array(diffableFindingSchema),
});

export interface FindingsReport {
  version: typeof FINDINGS_REPORT_VERSION;
  sessions: { total: number; completed: number };
  findings: DiffableFinding[];
}

/** The findings of a set of recorded sessions, in the file format `usertwin diff` compares. */
export function buildFindingsReport(sessions: readonly Trajectory[]): FindingsReport & { findings: Finding[] } {
  return {
    version: FINDINGS_REPORT_VERSION,
    sessions: { total: sessions.length, completed: sessions.filter((s) => s.status === 'done').length },
    findings: buildFindings(sessions),
  };
}
