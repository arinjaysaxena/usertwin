import type { Page } from 'playwright';
import type { Persona } from '../personas.js';
import { withVision } from './persona-env.js';
import {
  OVERLAY_ID,
  REGISTRY_KEY,
  clearMarksInPage,
  scanMarksInPage,
  type MarkScan,
  type MarkedElement,
} from './page-scripts.js';

export type { MarkBox, MarkScan, MarkState, MarkedElement } from './page-scripts.js';

export const DEFAULT_MAX_MARKS = 60;
const MAX_ARIA_CHARS = 6000;

export interface Observation {
  url: string;
  title: string;
  /** PNG with the set-of-marks overlay drawn on it. */
  screenshot: Buffer;
  marks: MarkedElement[];
  /** Playwright's YAML-like accessibility snapshot of the whole page, truncated. */
  aria: string;
  viewport: MarkScan['viewport'];
  scroll: MarkScan['scroll'];
  offscreen: number;
}

export interface ObserveOptions {
  maxMarks?: number;
  /** Draw numbered boxes on the screenshot. Defaults to true. */
  drawMarks?: boolean;
  /** `low` blurs and dims the screenshot like a low-vision user would see it. Defaults to normal. */
  vision?: Persona['vision'];
}

/** Number the visible interactive elements, optionally drawing the overlay. */
export async function markElements(page: Page, options: ObserveOptions = {}): Promise<MarkScan> {
  return page.evaluate(scanMarksInPage, {
    options: { draw: options.drawMarks ?? true, max: options.maxMarks ?? DEFAULT_MAX_MARKS },
    overlayId: OVERLAY_ID,
    registryKey: REGISTRY_KEY,
  });
}

export async function clearMarks(page: Page): Promise<void> {
  await page.evaluate(clearMarksInPage, { overlayId: OVERLAY_ID, registryKey: REGISTRY_KEY });
}

/** Accessibility snapshot of the page body, cut at a line boundary when it is very long. */
export async function ariaSnapshot(page: Page, maxChars = MAX_ARIA_CHARS): Promise<string> {
  const full = await page.locator('body').ariaSnapshot();
  if (full.length <= maxChars) return full;
  const cut = full.slice(0, maxChars);
  return `${cut.slice(0, cut.lastIndexOf('\n'))}\n- … (snapshot truncated)`;
}

/**
 * Observe the page: mark elements, screenshot the viewport with the overlay, then remove the
 * overlay so it can never interfere with the next action. The element registry stays in the page
 * until the next observation.
 */
export async function observe(page: Page, options: ObserveOptions = {}): Promise<Observation> {
  const scan = await markElements(page, options);
  let screenshot: Buffer;
  try {
    screenshot = await withVision(page, options.vision ?? 'normal', () => page.screenshot({ type: 'png' }));
  } finally {
    await page.evaluate((id) => {
      document.getElementById(id)?.remove();
    }, OVERLAY_ID);
  }
  return {
    url: page.url(),
    title: await page.title(),
    screenshot,
    marks: scan.marks,
    aria: await ariaSnapshot(page),
    viewport: scan.viewport,
    scroll: scan.scroll,
    offscreen: scan.offscreen,
  };
}

/** One line per mark in the compact form shown to the model: `[3] button "Invite" (disabled)`. */
export function describeMarks(marks: readonly MarkedElement[]): string {
  return marks
    .map((m) => {
      const flags: string[] = [];
      if (m.state.disabled) flags.push('disabled');
      if (m.state.checked !== undefined) flags.push(m.state.checked === 'mixed' ? 'mixed' : m.state.checked ? 'checked' : 'unchecked');
      if (m.state.expanded !== undefined) flags.push(m.state.expanded ? 'expanded' : 'collapsed');
      if (m.state.required) flags.push('required');
      if (m.state.invalid) flags.push('invalid');
      if (m.state.readonly) flags.push('readonly');
      if (m.state.value) flags.push(`value=${JSON.stringify(m.state.value)}`);
      const suffix = flags.length ? ` (${flags.join(', ')})` : '';
      return `[${String(m.mark)}] ${m.role} ${JSON.stringify(m.name)}${suffix}`;
    })
    .join('\n');
}
