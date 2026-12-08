import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import type { Page } from 'playwright';
import { axeViolationSchema, type AxeViolation, type PageA11y } from './schema.js';

let axeSource: Promise<string> | undefined;

/** The axe-core bundle, read once per process. */
function loadAxeSource(): Promise<string> {
  axeSource ??= readFile(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
  return axeSource;
}

interface RawNode {
  target: unknown[];
  html: string;
  failureSummary?: string;
}

interface RawViolation {
  id: string;
  impact?: string | null;
  help: string;
  helpUrl?: string;
  nodes: RawNode[];
}

function selectorOf(target: unknown[]): string {
  return target.map((part) => (Array.isArray(part) ? part.map(String).join(' >> ') : String(part))).join(' >> ');
}

/** Turn axe-core's raw violations into the stored shape. Unknown impacts count as minor. */
export function normalizeViolations(raw: readonly RawViolation[]): AxeViolation[] {
  return raw
    .map((v) =>
      axeViolationSchema.parse({
        ruleId: v.id,
        impact: v.impact && ['minor', 'moderate', 'serious', 'critical'].includes(v.impact) ? v.impact : 'minor',
        help: v.help,
        ...(v.helpUrl ? { helpUrl: v.helpUrl } : {}),
        nodes: v.nodes.map((n) => ({
          selector: selectorOf(n.target),
          html: n.html.length > 300 ? `${n.html.slice(0, 299)}…` : n.html,
          ...(n.failureSummary ? { summary: n.failureSummary.replace(/\s+/g, ' ').trim() } : {}),
        })),
      }),
    )
    .sort((a, b) => a.ruleId.localeCompare(b.ruleId));
}

/** Run axe-core on the current page. A page that axe cannot analyse yields an `error`, never a throw. */
export async function auditPage(page: Page): Promise<PageA11y> {
  const url = page.url();
  try {
    await page.evaluate(await loadAxeSource());
    const raw = await page.evaluate(async () => {
      const axe = (window as unknown as { axe: { run: () => Promise<{ violations: unknown[] }> } }).axe;
      return (await axe.run()).violations;
    });
    return { url, violations: normalizeViolations(raw as RawViolation[]) };
  } catch (error) {
    return { url, violations: [], error: error instanceof Error ? error.message : String(error) };
  }
}
