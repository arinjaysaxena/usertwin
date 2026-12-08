import { z } from 'zod';

export const axeImpactSchema = z.enum(['minor', 'moderate', 'serious', 'critical']);

export const axeNodeSchema = z.object({
  /** CSS selector axe reports for the offending element (frames and shadow roots joined with ` >> `). */
  selector: z.string(),
  html: z.string(),
  /** Why this node failed, e.g. the measured contrast ratio. */
  summary: z.string().optional(),
});

export const axeViolationSchema = z.object({
  ruleId: z.string().min(1),
  impact: axeImpactSchema,
  help: z.string(),
  helpUrl: z.string().optional(),
  nodes: z.array(axeNodeSchema),
});

/** The axe-core result for one visited page. */
export const pageA11ySchema = z.object({
  url: z.string(),
  violations: z.array(axeViolationSchema),
  /** Set when axe could not run on the page; violations is then empty. */
  error: z.string().optional(),
});

export type AxeImpact = z.infer<typeof axeImpactSchema>;
export type AxeNode = z.infer<typeof axeNodeSchema>;
export type AxeViolation = z.infer<typeof axeViolationSchema>;
export type PageA11y = z.infer<typeof pageA11ySchema>;
