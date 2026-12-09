import type { Trajectory } from './trajectory/schema.js';

/** Marker in the viewer's HTML template where the report data is inserted. */
export const REPORT_DATA_MARKER = '<!--usertwin:data-->';

/** Serialise to JSON that is safe inside an inline `<script>` element. */
function scriptSafeJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

/**
 * Embed sessions (and optionally their screenshots as data URLs, keyed by the path recorded in
 * each step) into the single-file viewer template, giving a report that opens offline.
 */
export function embedReport(template: string, sessions: readonly Trajectory[], assets: Readonly<Record<string, string>> = {}): string {
  if (!template.includes(REPORT_DATA_MARKER)) {
    throw new Error(`The viewer template has no ${REPORT_DATA_MARKER} marker; rebuild packages/viewer`);
  }
  const script = `<script>window.__USERTWIN_DATA__=${scriptSafeJson(sessions)};window.__USERTWIN_ASSETS__=${scriptSafeJson(assets)};</script>`;
  // A replacer function, so `$` sequences in the data are not treated as replacement patterns.
  return template.replace(REPORT_DATA_MARKER, () => script);
}
