import type { ElementHandle, Page } from 'playwright';
import type { Action } from '../actions.js';
import { REGISTRY_KEY } from './page-scripts.js';

export interface ExecuteOptions {
  /** Use touch taps instead of mouse clicks (mobile personas). */
  touch?: boolean;
  /** Reach and activate controls with the keyboard only (Tab, Enter, Space); no pointer events. */
  keyboard?: boolean;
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
  | { ok: true; kind: 'interaction'; detail: string; point?: { x: number; y: number }; focusVisible?: boolean }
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

/** Upper bound on Tab presses while looking for a control, so a focus trap cannot hang a session. */
export const MAX_TAB_PRESSES = 250;

type Reached = { reached: true; presses: number; focusVisible: boolean } | { reached: false; presses: number; reason: 'not-focusable' | 'unreachable' };

/**
 * A fingerprint of everything that can draw a focus indicator on an element: outline, shadow,
 * borders, background, text colour and decoration, filter. Running transitions are finished first,
 * so a style that fades in is read in its final state.
 */
function paintSignature(n: Element): string {
  for (const a of n.getAnimations()) {
    try {
      a.finish();
    } catch {
      // an infinite animation cannot be finished; its current value is what a user sees
    }
  }
  const cs = getComputedStyle(n);
  return [
    cs.outlineStyle, cs.outlineWidth, cs.outlineColor, cs.outlineOffset, cs.boxShadow,
    cs.borderTopStyle, cs.borderTopWidth, cs.borderTopColor, cs.borderRightStyle, cs.borderRightWidth, cs.borderRightColor,
    cs.borderBottomStyle, cs.borderBottomWidth, cs.borderBottomColor, cs.borderLeftStyle, cs.borderLeftWidth, cs.borderLeftColor,
    cs.backgroundColor, cs.backgroundImage, cs.color, cs.textDecorationLine, cs.textDecorationColor, cs.filter, cs.opacity,
  ].join('|');
}

/**
 * Move focus to `el` the way a keyboard user does: start from the top of the page and press Tab
 * until the element has focus. An element that cannot take focus at all (a `div` with a click
 * handler and no `tabindex`) or that Tab never lands on before focus wraps around is reported as
 * not reachable; that is the finding, so the number of presses is returned for the step's detail.
 * When it is reached, `focusVisible` says whether focus changed how the element is painted (outline,
 * shadow, border, background, colour, decoration or filter) compared with the unfocused state.
 */
export async function reachByKeyboard(page: Page, el: ElementHandle): Promise<Reached> {
  const focusable = await el.evaluate((n) => {
    const e = n as HTMLElement;
    return e.tabIndex >= 0 && !(e as HTMLButtonElement).disabled && e.getClientRects().length > 0;
  });
  if (!focusable) return { reached: false, presses: 0, reason: 'not-focusable' };
  // Reset the sequential focus starting point to the top of the document.
  await page.evaluate(() => {
    (document.activeElement as HTMLElement | null)?.blur();
    window.getSelection()?.removeAllRanges();
    document.body.setAttribute('tabindex', '-1');
    document.body.focus();
    document.body.removeAttribute('tabindex');
    (document.activeElement as HTMLElement | null)?.blur();
  });
  const unfocused = await el.evaluate(paintSignature);
  let first: ElementHandle | undefined;
  try {
    for (let presses = 1; presses <= MAX_TAB_PRESSES; presses++) {
      await page.keyboard.press('Tab');
      if (await el.evaluate((n) => n === document.activeElement)) {
        const focusVisible = (await el.evaluate(paintSignature)) !== unfocused;
        return { reached: true, presses, focusVisible };
      }
      const current = (await page.evaluateHandle(() => document.activeElement)).asElement();
      if (!current) continue;
      if (!first) {
        first = current;
        continue;
      }
      const wrapped = await first.evaluate((a, b) => a === b, current);
      await current.dispose();
      if (wrapped) return { reached: false, presses, reason: 'unreachable' };
    }
    return { reached: false, presses: MAX_TAB_PRESSES, reason: 'unreachable' };
  } finally {
    await first?.dispose();
  }
}

function unreachable(mark: number, outcome: Extract<Reached, { reached: false }>): ExecutionOutcome {
  return invalid(
    outcome.reason === 'not-focusable'
      ? `element [${String(mark)}] cannot be reached with the keyboard: it is not focusable`
      : `element [${String(mark)}] could not be reached with the Tab key after ${String(outcome.presses)} presses`,
  );
}

/** Space activates checkboxes, radios and summaries; Enter activates links and buttons. */
async function activateByKeyboard(page: Page, el: ElementHandle): Promise<void> {
  const useSpace = await el.evaluate((n) => {
    if (n instanceof HTMLInputElement) return ['checkbox', 'radio'].includes(n.type);
    const e = n as HTMLElement;
    return e.tagName.toLowerCase() === 'summary' || e.getAttribute('role') === 'checkbox';
  });
  await page.keyboard.press(useSpace ? 'Space' : 'Enter');
}

/**
 * Carry out one agent action in the page. Clicks are real pointer events at the element's centre,
 * so overlays and disabled controls behave as they would for a person: the click lands, and effect
 * detection decides whether it did anything.
 */
export async function executeAction(page: Page, action: Action, options: ExecuteOptions = {}): Promise<ExecutionOutcome> {
  const touch = options.touch ?? false;
  const keyboard = options.keyboard ?? false;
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
        if (keyboard) {
          const reach = await reachByKeyboard(page, el);
          if (!reach.reached) return unreachable(action.mark, reach);
          await activateByKeyboard(page, el);
          return { ok: true, kind: 'interaction', detail: `pressed a key on [${String(action.mark)}] after ${String(reach.presses)} Tab presses`, focusVisible: reach.focusVisible };
        }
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
        let point: { x: number; y: number } | undefined;
        let focusVisible: boolean | undefined;
        if (keyboard) {
          const reach = await reachByKeyboard(page, el);
          if (!reach.reached) return unreachable(action.mark, reach);
          focusVisible = reach.focusVisible;
        } else {
          point = await pointFor(el);
          if (!point) return invalid(`element [${String(action.mark)}] is not visible`);
          await pointerActivate(page, point, touch);
        }
        await page.keyboard.press('ControlOrMeta+A');
        await page.keyboard.press('Backspace');
        const submit = action.text.endsWith('\n');
        const text = submit ? action.text.slice(0, -1) : action.text;
        if (text) await page.keyboard.type(text);
        if (submit) await page.keyboard.press('Enter');
        return { ok: true, kind: 'interaction', detail: `typed into [${String(action.mark)}]${submit ? ' and pressed Enter' : ''}`, ...(point ? { point } : {}), ...(focusVisible === undefined ? {} : { focusVisible }) };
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
        let focusVisible: boolean | undefined;
        if (keyboard) {
          const reach = await reachByKeyboard(page, el);
          if (!reach.reached) return unreachable(action.mark, reach);
          focusVisible = reach.focusVisible;
        }
        const options = await el.evaluate((n) => Array.from((n as HTMLSelectElement).options, (o) => ({ label: o.label || o.text, value: o.value, disabled: o.disabled })));
        const wanted = action.option.trim().toLowerCase();
        const match = options.find((o) => !o.disabled && (o.label.trim().toLowerCase() === wanted || o.value.toLowerCase() === wanted));
        if (!match) {
          const labels = options.filter((o) => !o.disabled).map((o) => JSON.stringify(o.label));
          return invalid(`no option ${JSON.stringify(action.option)} in [${String(action.mark)}]; choices: ${labels.join(', ')}`);
        }
        await el.selectOption({ value: match.value });
        return { ok: true, kind: 'interaction', detail: `selected ${JSON.stringify(match.label)} in [${String(action.mark)}]`, ...(focusVisible === undefined ? {} : { focusVisible }) };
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
