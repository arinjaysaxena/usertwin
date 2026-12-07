import type { SignalTarget } from '../signals/detectors.js';

/** What identifies "the same element" across sessions, personas and small page changes. */
export interface ElementFingerprint {
  /** ARIA role of the element, or `page` for a signal that is about a whole page. */
  role: string;
  /** Normalised accessible name; empty when the element has none. */
  name: string;
  /** Selector with volatile parts removed. Empty for page-level fingerprints. */
  selector: string;
  /** Path of the page with ids replaced, so `/orders/17` and `/orders/18` are one page. */
  urlPattern: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LONG_HEX = /^[0-9a-f]{12,}$/i;
const NUMERIC = /^\d+$/;

/** Reduce a page URL to a pattern: no host, query or fragment, and id-like path segments become `:id`. */
export function urlPattern(url: string): string {
  let path: string;
  try {
    path = new URL(url).pathname;
  } catch {
    path = url.split(/[?#]/)[0] ?? url;
  }
  const segments = path
    .split('/')
    .filter((s) => s !== '')
    .map((s) => {
      const decoded = safeDecode(s);
      return UUID.test(decoded) || LONG_HEX.test(decoded) || NUMERIC.test(decoded) ? ':id' : decoded.toLowerCase();
    });
  return `/${segments.join('/')}`;
}

function safeDecode(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

/** Lower-case, collapse whitespace and drop digits that are usually counters ("Cart (3)" is "Cart ()"). */
export function normalizeName(name: string): string {
  return name
    .toLowerCase()
    .replace(/\d+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** An id that looks generated (React `:r1:`, `ember123`, hashes) says nothing about the element. */
function isVolatileId(escaped: string): boolean {
  const id = escaped.replace(/\\(.)/g, '$1');
  return /\d{3,}/.test(id) || /^:.*:$/.test(id) || /^[0-9a-f]{8,}$/i.test(id);
}

/**
 * Keep the part of a CSS path that is stable: anything above the last id or data-attribute anchor is
 * dropped, and generated ids are replaced by a wildcard so they never split one element into many.
 */
export function stableSelector(selector: string): string {
  const parts = selector.split(' > ');
  let start = 0;
  parts.forEach((part, i) => {
    if (/#|\[data-[a-z-]+=/.test(part)) start = i;
  });
  return parts
    .slice(start)
    .map((part) => part.replace(/#((?:\\.|[^\s>[.:])+)/g, (match, id: string) => (isVolatileId(id) ? '#*' : match)))
    .join(' > ');
}

export function fingerprintTarget(target: SignalTarget, url: string): ElementFingerprint {
  return {
    role: target.role,
    name: normalizeName(target.name),
    selector: stableSelector(target.selector),
    urlPattern: urlPattern(url),
  };
}

export function fingerprintPage(url: string): ElementFingerprint {
  return { role: 'page', name: '', selector: '', urlPattern: urlPattern(url) };
}

/**
 * Two fingerprints describe the same problem when they are on the same page pattern and either share a
 * selector or share both role and a non-empty name (the selector can change between deploys; the label rarely does).
 */
export function fingerprintsMatch(a: ElementFingerprint, b: ElementFingerprint): boolean {
  if (a.urlPattern !== b.urlPattern) return false;
  if (a.role === 'page' || b.role === 'page') return a.role === b.role;
  if (a.selector !== '' && a.selector === b.selector) return true;
  return a.role === b.role && a.name !== '' && a.name === b.name;
}

/** A short, stable, deterministic id for a fingerprint (FNV-1a, 32 bit) for use in findings and baselines. */
export function fingerprintId(fp: ElementFingerprint): string {
  const text = [fp.urlPattern, fp.role, fp.selector !== '' ? fp.selector : fp.name].join('\u0000');
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}
