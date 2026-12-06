import type { ElementHandle, Page } from 'playwright';
import type { Action } from '../actions.js';
import { REGISTRY_KEY } from './page-scripts.js';

export interface ExecuteOptions {
  /** Use touch taps instead of mouse clicks (mobile personas). */
  touch?: boolean;
  /** How long `wait()` pauses, in milliseconds. */
  waitMs?: number;
  /** Time allowed for a back navigation, in milliseconds. */
  navigationTimeoutMs?: number;
}

/**
 * What happened when an action was carried out. `ok: false` means the action could not be
 * performed as asked (stale mark, wrong element kind, nothing to go back to): that is information
 * for the agent, not a crash. Real browser failures are thrown.
 */
export type ExecutionOutcome =
  | { ok: true; kind: 'interaction'; detail: string; point?: { x: number; y: number } }
  | { ok: true; kind: 'scroll'; detail: string; scrollY: { before: number; after: number } }
  | { ok: true; kind: 'terminal'; detail: string; status: 'done' | 'give_up' }
  | { ok: false; kind: 'invalid'; detail: string };

const DEFAULT_WAIT_MS = 1000;
const SETTLE_MS = 120;

async function resolveMark(page: Page, mark: number): Promise<ElementHandle | undefined> {
  const handle = await page.evaluateHandle(
    ({ key, index }) => {
      const registry = (window as unknown as Record<string, unknown>)[key];
      const el = Array.isArray(registry) ? (registry[index] as Element | undefined) : undefined;
      return el?.isConnected ? el : null;
    },
    { key: REGISTRY_KEY, index: mark },
  );
  const el = handle.asElement();
  if (!el) {
    await handle.dispose();
    return undefined;
  }
  return el;
}

function invalid(detail: string): ExecutionOutcome {
  return { ok: false, kind: 'invalid', detail };
}

async function pointFor(el: ElementHandle): Promise<{ x: number; y: number } | undefined> {
  const box = await el.boundingBox();
  if (!box || box.width <= 0 || box.height <= 0) return undefined;
  return { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) };
}

async function pointerActivate(page: Page, point: { x: number; y: number }, touch: boolean): Promise<void> {
  if (touch) await page.touchscreen.tap(point.x, point.y);
  else await page.mouse.click(point.x, point.y);
}

/**
 * Carry out one agent action in the page. Clicks are real pointer events at the element's centre,
 * so overlays and disabled controls behave as they would for a person: the click lands, and effect
 * detection decides whether it did anything.
 */
export async function executeAction(page: Page, action: Action, options: ExecuteOptions = {}): Promise<ExecutionOutcome> {
  const touch = options.touch ?? false;
  switch (action.action) {
    case 'done':
      return { ok: true, kind: 'terminal', status: 'done', detail: action.summary };
    case 'give_up':
      return { ok: true, kind: 'terminal', status: 'give_up', detail: action.reason };
    case 'wait':
      await page.waitForTimeout(options.waitMs ?? DEFAULT_WAIT_MS);
      return { ok: true, kind: 'interaction', detail: 'waited' };
    case 'scroll': {
      const before = await page.evaluate(() => window.scrollY);
      await page.mouse.wheel(0, action.direction === 'down' ? action.amount : -action.amount);
      await page.waitForTimeout(SETTLE_MS);
      const after = await page.evaluate(() => window.scrollY);
      return { ok: true, kind: 'scroll', detail: `scrolled ${action.direction} by ${String(Math.round(Math.abs(after - before)))}px`, scrollY: { before, after } };
    }
    case 'back': {
      const response = await page.goBack({ waitUntil: 'load', timeout: options.navigationTimeoutMs ?? 10_000 });
      if (response === null && !(await hasHistoryEntry(page))) return invalid('there is no earlier page to go back to');
      return { ok: true, kind: 'interaction', detail: `went back to ${page.url()}` };
    }
    case 'click': {
      const el = await resolveMark(page, action.mark);
      if (!el) return invalid(unknownMark(action.mark));
      try {
        const point = await pointFor(el);
        if (!point) return invalid(`element [${String(action.mark)}] is not visible`);
        await pointerActivate(page, point, touch);
        return { ok: true, kind: 'interaction', detail: `clicked [${String(action.mark)}]`, point };
      } finally {
        await el.dispose();
      }
    }
    case 'type': {
      const el = await resolveMark(page, action.mark);
      if (!el) return invalid(unknownMark(action.mark));
      try {
        if (!(await isTextEntry(el))) return invalid(`element [${String(action.mark)}] is not a text field`);
        const point = await pointFor(el);
        if (!point) return invalid(`element [${String(action.mark)}] is not visible`);
        await pointerActivate(page, point, touch);
        await page.keyboard.press('ControlOrMeta+A');
        await page.keyboard.press('Backspace');
        const submit = action.text.endsWith('\n');
        const text = submit ? action.text.slice(0, -1) : action.text;
        if (text) await page.keyboard.type(text);
        if (submit) await page.keyboard.press('Enter');
        return { ok: true, kind: 'interaction', detail: `typed into [${String(action.mark)}]${submit ? ' and pressed Enter' : ''}`, point };
      } finally {
        await el.dispose();
      }
    }
    case 'select': {
      const el = await resolveMark(page, action.mark);
      if (!el) return invalid(unknownMark(action.mark));
      try {
        const tag = await el.evaluate((n) => (n as HTMLElement).tagName.toLowerCase());
        if (tag !== 'select') return invalid(`element [${String(action.mark)}] is not a dropdown`);
        const options = await el.evaluate((n) => Array.from((n as HTMLSelectElement).options, (o) => ({ label: o.label || o.text, value: o.value, disabled: o.disabled })));
        const wanted = action.option.trim().toLowerCase();
        const match = options.find((o) => !o.disabled && (o.label.trim().toLowerCase() === wanted || o.value.toLowerCase() === wanted));
        if (!match) {
          const labels = options.filter((o) => !o.disabled).map((o) => JSON.stringify(o.label));
          return invalid(`no option ${JSON.stringify(action.option)} in [${String(action.mark)}]; choices: ${labels.join(', ')}`);
        }
        await el.selectOption({ value: match.value });
        return { ok: true, kind: 'interaction', detail: `selected ${JSON.stringify(match.label)} in [${String(action.mark)}]` };
      } finally {
        await el.dispose();
      }
    }
  }
}

function unknownMark(mark: number): string {
  return `there is no element [${String(mark)}] on the page (it may have changed since the last observation)`;
}

async function hasHistoryEntry(page: Page): Promise<boolean> {
  return page.evaluate(() => window.history.length > 1);
}

async function isTextEntry(el: ElementHandle): Promise<boolean> {
  return el.evaluate((n) => {
    if (n instanceof HTMLTextAreaElement) return !n.readOnly && !n.disabled;
    if (n instanceof HTMLInputElement) {
      const textual = ['text', 'email', 'password', 'search', 'tel', 'url', 'number', 'date', 'time', ''];
      return textual.includes(n.type) && !n.readOnly && !n.disabled;
    }
    return (n as HTMLElement).isContentEditable;
  });
}
