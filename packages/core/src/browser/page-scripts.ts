/// <reference lib="dom" />
/**
 * Functions in this file run INSIDE the page (they are serialised by Playwright), so they must be
 * fully self-contained: no imports, no references to module-level values.
 */

export interface MarkBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface MarkState {
  disabled?: boolean;
  checked?: boolean | 'mixed';
  expanded?: boolean;
  required?: boolean;
  invalid?: boolean;
  readonly?: boolean;
  /** Current value of a text-like field (never populated for password inputs). */
  value?: string;
}

export interface MarkedElement {
  mark: number;
  tag: string;
  role: string;
  /** Accessible name, computed in the simplified way assistive technology would. */
  name: string;
  state: MarkState;
  /** Page-viewport coordinates in CSS pixels. */
  box: MarkBox;
  /** Stable CSS path (ids and data attributes win over structural position). */
  selector: string;
  href?: string;
}

export interface MarkScan {
  marks: MarkedElement[];
  viewport: { width: number; height: number };
  scroll: { x: number; y: number; maxY: number };
  /** Visible interactive elements that are outside the current viewport. */
  offscreen: number;
}

export interface ScanOptions {
  /** Draw numbered boxes over every marked element. */
  draw: boolean;
  /** Upper bound on marks, to keep prompts small on very dense pages. */
  max: number;
}

export const OVERLAY_ID = '__usertwin_marks__';
export const REGISTRY_KEY = '__usertwinMarks';

/** Remove the overlay and forget the registry. Safe to call on a clean page. */
export function clearMarksInPage(args: { overlayId: string; registryKey: string }): void {
  document.getElementById(args.overlayId)?.remove();
  Reflect.deleteProperty(window, args.registryKey);
}

/**
 * Find interactive elements that are visible in the viewport, number them in document order,
 * optionally draw the set-of-marks overlay, and keep the element handles in a page-side registry
 * so later actions can address them by mark number.
 */
export function scanMarksInPage(args: {
  options: ScanOptions;
  overlayId: string;
  registryKey: string;
}): MarkScan {
  const { options, overlayId, registryKey } = args;
  document.getElementById(overlayId)?.remove();

  const SELECTOR = [
    'a[href]',
    'button',
    'input:not([type=hidden])',
    'select',
    'textarea',
    'summary',
    '[role=button]',
    '[role=link]',
    '[role=tab]',
    '[role=menuitem]',
    '[role=checkbox]',
    '[role=switch]',
    '[role=option]',
    '[contenteditable=""]',
    '[contenteditable=true]',
    '[onclick]',
    '[tabindex]:not([tabindex="-1"])',
  ].join(',');

  const vw = window.innerWidth;
  const vh = window.innerHeight;

  function isRendered(el: Element): boolean {
    for (let cur: Element | null = el; cur; cur = cur.parentElement) {
      const style = getComputedStyle(cur);
      if (style.display === 'none' || style.visibility === 'hidden') return false;
      if (cur.getAttribute('aria-hidden') === 'true' || (cur as HTMLElement).hidden) return false;
    }
    return true;
  }

  function text(el: Element): string {
    return el.textContent.replace(/\s+/g, ' ').trim();
  }

  function roleOf(el: Element): string {
    const explicit = el.getAttribute('role');
    if (explicit) return explicit.split(/\s+/)[0] ?? explicit;
    const tag = el.tagName.toLowerCase();
    if (tag === 'a') return 'link';
    if (tag === 'button' || tag === 'summary') return 'button';
    if (tag === 'select') return (el as HTMLSelectElement).multiple ? 'listbox' : 'combobox';
    if (tag === 'textarea') return 'textbox';
    if (tag === 'input') {
      const type = ((el as HTMLInputElement).type || 'text').toLowerCase();
      if (['button', 'submit', 'reset', 'image'].includes(type)) return 'button';
      if (type === 'checkbox' || type === 'radio') return type;
      if (type === 'range') return 'slider';
      if (type === 'number') return 'spinbutton';
      if (type === 'search') return 'searchbox';
      return 'textbox';
    }
    return 'generic';
  }

  function nameOf(el: Element): string {
    const label = el.getAttribute('aria-label')?.trim();
    if (label) return label;
    const labelledby = el.getAttribute('aria-labelledby');
    if (labelledby) {
      const joined = labelledby
        .split(/\s+/)
        .map((id) => document.getElementById(id))
        .filter((n): n is HTMLElement => n !== null)
        .map(text)
        .join(' ')
        .trim();
      if (joined) return joined;
    }
    const control = el as HTMLInputElement;
    if ('labels' in control && control.labels && control.labels.length > 0) {
      const joined = Array.from(control.labels).map(text).join(' ').trim();
      if (joined) return joined;
    }
    const tag = el.tagName.toLowerCase();
    if (tag === 'input') {
      const type = (control.type || 'text').toLowerCase();
      if (['button', 'submit', 'reset'].includes(type) && control.value) return control.value;
      if (type === 'image') return el.getAttribute('alt')?.trim() ?? '';
    }
    const inner = text(el);
    if (inner) return inner;
    const img = el.querySelector('img[alt]');
    if (img?.getAttribute('alt')) return img.getAttribute('alt')?.trim() ?? '';
    return (
      el.getAttribute('placeholder')?.trim() ?? el.getAttribute('title')?.trim() ?? ''
    );
  }

  function stateOf(el: Element): MarkState {
    const state: MarkState = {};
    const control = el as HTMLInputElement;
    if ((control as { disabled?: boolean }).disabled || el.getAttribute('aria-disabled') === 'true') {
      state.disabled = true;
    }
    const ariaChecked = el.getAttribute('aria-checked');
    if (ariaChecked === 'mixed') state.checked = 'mixed';
    else if (ariaChecked === 'true' || ariaChecked === 'false') state.checked = ariaChecked === 'true';
    else if (control.type === 'checkbox' || control.type === 'radio') state.checked = control.checked;
    const expanded = el.getAttribute('aria-expanded');
    if (expanded === 'true' || expanded === 'false') state.expanded = expanded === 'true';
    else if (el.tagName === 'SUMMARY') state.expanded = (el.parentElement as HTMLDetailsElement).open;
    if (control.required || el.getAttribute('aria-required') === 'true') state.required = true;
    if (el.getAttribute('aria-invalid') === 'true') state.invalid = true;
    else if ('validity' in control && control.willValidate && !control.validity.valid && control.value) {
      state.invalid = true;
    }
    if (control.readOnly) state.readonly = true;
    const tag = el.tagName.toLowerCase();
    if ((tag === 'input' || tag === 'textarea') && control.type !== 'password' && control.value) {
      if (!['checkbox', 'radio', 'button', 'submit', 'reset'].includes(control.type)) {
        state.value = control.value.slice(0, 80);
      }
    } else if (tag === 'select') {
      state.value = (el as HTMLSelectElement).selectedOptions[0]?.text.trim().slice(0, 80) ?? '';
    }
    return state;
  }

  function cssPath(el: Element): string {
    const parts: string[] = [];
    for (let cur: Element | null = el; cur && cur !== document.documentElement; cur = cur.parentElement) {
      const node: Element = cur;
      const tag = node.tagName.toLowerCase();
      if (node.id && document.querySelectorAll(`#${CSS.escape(node.id)}`).length === 1) {
        parts.unshift(`${tag}#${CSS.escape(node.id)}`);
        break;
      }
      const attr = ['data-testid', 'data-test', 'data-qa', 'data-flaw'].find((a) => node.hasAttribute(a));
      if (attr) {
        parts.unshift(`${tag}[${attr}="${node.getAttribute(attr) ?? ''}"]`);
        if (document.querySelectorAll(parts.join(' > ')).length === 1) break;
        continue;
      }
      const siblings = node.parentElement ? Array.from(node.parentElement.children) : [];
      const sameTag = siblings.filter((c) => c.tagName === node.tagName);
      parts.unshift(sameTag.length > 1 ? `${tag}:nth-of-type(${String(sameTag.indexOf(node) + 1)})` : tag);
    }
    return parts.join(' > ');
  }

  const visible: { el: Element; rect: DOMRect }[] = [];
  let offscreen = 0;
  for (const el of Array.from(document.querySelectorAll(SELECTOR))) {
    const rect = el.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2 || !isRendered(el)) continue;
    const inView = rect.bottom > 0 && rect.right > 0 && rect.top < vh && rect.left < vw;
    if (inView) visible.push({ el, rect });
    else offscreen++;
  }
  const kept = visible.slice(0, options.max);
  offscreen += visible.length - kept.length;

  const marks: MarkedElement[] = kept.map(({ el, rect }, mark) => {
    const href = el.getAttribute('href');
    const out: MarkedElement = {
      mark,
      tag: el.tagName.toLowerCase(),
      role: roleOf(el),
      name: nameOf(el).replace(/\s+/g, ' ').slice(0, 120),
      state: stateOf(el),
      box: {
        x: Math.round(Math.max(rect.left, 0)),
        y: Math.round(Math.max(rect.top, 0)),
        w: Math.round(Math.min(rect.right, vw) - Math.max(rect.left, 0)),
        h: Math.round(Math.min(rect.bottom, vh) - Math.max(rect.top, 0)),
      },
      selector: cssPath(el),
    };
    if (href !== null) out.href = href;
    return out;
  });

  (window as unknown as Record<string, unknown>)[registryKey] = kept.map((k) => k.el);

  if (options.draw) {
    const overlay = document.createElement('div');
    overlay.id = overlayId;
    overlay.setAttribute('aria-hidden', 'true');
    overlay.style.cssText =
      'position:fixed;inset:0;pointer-events:none;z-index:2147483647;margin:0;padding:0;';
    for (const m of marks) {
      const box = document.createElement('div');
      box.style.cssText =
        `position:absolute;left:${String(m.box.x)}px;top:${String(m.box.y)}px;` +
        `width:${String(m.box.w)}px;height:${String(m.box.h)}px;` +
        'box-sizing:border-box;border:2px solid #e11d48;background:rgba(225,29,72,0.08);';
      const tag = document.createElement('span');
      tag.textContent = String(m.mark);
      tag.style.cssText =
        'position:absolute;left:-2px;top:-2px;transform:translateY(-100%);background:#e11d48;color:#fff;' +
        'font:700 12px/1 system-ui,sans-serif;padding:2px 4px;border-radius:3px 3px 0 0;';
      if (m.box.y < 16) tag.style.transform = 'none';
      box.appendChild(tag);
      overlay.appendChild(box);
    }
    document.documentElement.appendChild(overlay);
  }

  const doc = document.documentElement;
  return {
    marks,
    viewport: { width: vw, height: vh },
    scroll: {
      x: Math.round(window.scrollX),
      y: Math.round(window.scrollY),
      maxY: Math.max(0, Math.round(doc.scrollHeight - vh)),
    },
    offscreen,
  };
}
