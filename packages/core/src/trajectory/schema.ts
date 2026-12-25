import { z } from 'zod';
import { pageA11ySchema } from '../a11y/schema.js';
import { actionSchema } from '../actions.js';

export const TRAJECTORY_VERSION = 1;

const markBox = z.object({ x: z.number(), y: z.number(), w: z.number(), h: z.number() });

const markState = z.object({
  disabled: z.boolean().optional(),
  checked: z.union([z.boolean(), z.literal('mixed')]).optional(),
  expanded: z.boolean().optional(),
  required: z.boolean().optional(),
  invalid: z.boolean().optional(),
  readonly: z.boolean().optional(),
  value: z.string().optional(),
});

export const recordedMarkSchema = z.object({
  mark: z.number().int().nonnegative(),
  tag: z.string(),
  role: z.string(),
  name: z.string(),
  state: markState,
  box: markBox,
  selector: z.string(),
  href: z.string().optional(),
  newWindow: z.boolean().optional(),
  contrast: z.number().positive().optional(),
  largeText: z.boolean().optional(),
});

export const effectSchema = z.object({
  kind: z.enum(['navigation', 'validation', 'dom-change', 'input', 'network', 'scroll', 'none']),
  evidence: z.object({
    urlBefore: z.string(),
    urlAfter: z.string(),
    navigations: z.number().int().nonnegative(),
    mutations: z.number().int().nonnegative(),
    inputEvents: z.number().int().nonnegative(),
    requests: z.number().int().nonnegative(),
    hashDistance: z.number().int().nonnegative(),
    scrollBefore: z.number(),
    scrollAfter: z.number(),
    newMessages: z.array(z.string()),
  }),
  messages: z.array(z.string()),
});

export const stepOutcomeSchema = z.object({
  ok: z.boolean(),
  detail: z.string(),
  point: z.object({ x: z.number(), y: z.number() }).optional(),
  /** Set to true when a keyboard-only step focused the control with Tab and nothing about it looked different. */
  noFocusIndicator: z.boolean().optional(),
});

export const stepSchema = z.object({
  index: z.number().int().nonnegative(),
  url: z.string(),
  title: z.string(),
  /** Screenshot path relative to the sessions directory, with the set-of-marks overlay drawn. */
  screenshot: z.string(),
  viewport: z.object({ width: z.number(), height: z.number() }),
  scrollY: z.number(),
  marks: z.array(recordedMarkSchema),
  action: actionSchema,
  outcome: stepOutcomeSchema,
  effect: effectSchema.optional(),
  /** Hash of the visible DOM text used to recognise a revisited state. */
  stateHash: z.string(),
  startedAt: z.string(),
  durationMs: z.number().nonnegative(),
});

export const sessionStatusSchema = z.enum(['running', 'done', 'gave_up', 'budget', 'agent_error']);

/** Position of a session inside a journey: a chain of tasks one persona does in the same browser. */
export const journeySchema = z.object({
  id: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/),
  /** 1-based position of this task in the chain. */
  position: z.number().int().min(1),
  /** Number of tasks in the chain. */
  of: z.number().int().min(1),
});

export const trajectorySchema = z.object({
  version: z.literal(TRAJECTORY_VERSION),
  id: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/),
  task: z.string(),
  startUrl: z.string(),
  persona: z.string(),
  /** The persona used a touch screen; set so signals that only matter for fingers can be computed from the recording alone. */
  touch: z.boolean().optional(),
  /** Present when the session is one task of a multi-task journey. */
  journey: journeySchema.optional(),
  startedAt: z.string(),
  finishedAt: z.string().optional(),
  status: sessionStatusSchema,
  /** Why the session ended: the agent's summary or give-up reason, or the error message. */
  endReason: z.string().optional(),
  steps: z.array(stepSchema),
  /** axe-core results for each distinct page the session visited. */
  a11y: z.array(pageA11ySchema).optional(),
});

export type Journey = z.infer<typeof journeySchema>;
export type RecordedMark = z.infer<typeof recordedMarkSchema>;
export type RecordedEffect = z.infer<typeof effectSchema>;
export type TrajectoryStep = z.infer<typeof stepSchema>;
export type SessionStatus = z.infer<typeof sessionStatusSchema>;
export type Trajectory = z.infer<typeof trajectorySchema>;
