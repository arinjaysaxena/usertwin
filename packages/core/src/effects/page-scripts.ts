/// <reference lib="dom" />
/** Self-contained functions that run inside the page (serialised by Playwright): no imports, no outer references. */

export const EFFECT_KEY = '__usertwinEffects';

export interface PageEffectState {
  mutations: number;
  inputEvents: number;
  lastActivity: number;
  scrollY: number;
}

/** Install the MutationObserver and input listeners once per document. Safe to run repeatedly. */
export function installEffectProbe(args: { key: string; overlayId: string }): void {
  const w = window as unknown as Record<string, unknown>;
  if (w[args.key]) return;
  const state: PageEffectState = { mutations: 0, inputEvents: 0, lastActivity: 0, scrollY: 0 };
  w[args.key] = state;

  const ignore = (node: Node | null): boolean => {
    for (let n: Node | null = node; n; n = n.parentNode) {
      if (n instanceof Element && n.id === args.overlayId) return true;
    }
    return false;
  };

  const start = (): void => {
    const observer = new MutationObserver((records) => {
      const relevant = records.filter((r) => !ignore(r.target));
      if (relevant.length === 0) return;
      state.mutations += relevant.length;
      state.lastActivity = performance.now();
    });
    observer.observe(document.documentElement, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: ['class', 'style', 'hidden', 'open', 'disabled', 'aria-expanded', 'aria-hidden', 'aria-invalid', 'aria-checked', 'aria-selected', 'aria-busy', 'role'],
    });
  };
  // `documentElement` is null when the init script runs before parsing starts.
  if ((document as { documentElement: HTMLElement | null }).documentElement) start();
  else document.addEventListener('readystatechange', start, { once: true });

  const onInput = (): void => {
    state.inputEvents += 1;
    state.lastActivity = performance.now();
  };
  document.addEventListener('input', onInput, true);
  document.addEventListener('change', onInput, true);
}

export function resetEffectProbe(key: string): void {
  const state = (window as unknown as Record<string, PageEffectState | undefined>)[key];
  if (!state) return;
  state.mutations = 0;
  state.inputEvents = 0;
  state.lastActivity = 0;
}

export interface ProbeReading {
  installed: boolean;
  mutations: number;
  inputEvents: number;
  /** Milliseconds since the last mutation or input event (Infinity-like large number when none). */
  quietForMs: number;
  scrollY: number;
  messages: string[];
}

/** Read the counters and every validation message currently visible on the page. */
export function readEffectProbe(key: string): ProbeReading {
  const state = (window as unknown as Record<string, PageEffectState | undefined>)[key];

  const visible = (el: Element): boolean => {
    for (let cur: Element | null = el; cur; cur = cur.parentElement) {
      const style = getComputedStyle(cur);
      if (style.display === 'none' || style.visibility === 'hidden' || (cur as HTMLElement).hidden) return false;
    }
    return true;
  };
  const clean = (s: string): string => s.replace(/\s+/g, ' ').trim();

  const messages = new Set<string>();
  document.querySelectorAll('[role=alert], [aria-live=assertive], .error, .invalid-feedback, [data-error]').forEach((el) => {
    const t = clean(el.textContent);
    if (t && visible(el)) messages.add(t);
  });
  document.querySelectorAll('input, select, textarea').forEach((el) => {
    const field = el as HTMLInputElement;
    let userInvalid = false;
    try {
      userInvalid = field.matches(':user-invalid');
    } catch {
      userInvalid = false;
    }
    if (userInvalid && field.validationMessage && visible(el)) messages.add(clean(field.validationMessage));
  });

  return {
    installed: state !== undefined,
    mutations: state?.mutations ?? 0,
    inputEvents: state?.inputEvents ?? 0,
    quietForMs: state && state.lastActivity > 0 ? performance.now() - state.lastActivity : 1e9,
    scrollY: Math.round(window.scrollY),
    messages: [...messages],
  };
}
