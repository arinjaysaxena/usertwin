import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { ConfigError } from '@usertwin/core';

/** The file read when `--ignore` is not given and it exists in the working directory. */
export const DEFAULT_IGNORE_FILE = '.usertwinignore';

/** Findings a team has looked at and accepted, so they stop failing gates and filing issues. */
export interface IgnoreList {
  /** Absolute path the list came from. */
  file: string;
  /** Finding ids, with the reason written after `#` on the same line (or ''). */
  entries: Map<string, string>;
}

/**
 * Parse an ignore file: one finding id per line, `#` starts a comment, so
 * `a1b2c3d4e5f6  # accepted: the legacy form is being replaced` records why.
 */
export function parseIgnoreList(text: string, file: string): IgnoreList {
  const entries = new Map<string, string>();
  for (const [index, raw] of text.split(/\r?\n/).entries()) {
    const hash = raw.indexOf('#');
    const id = (hash === -1 ? raw : raw.slice(0, hash)).trim();
    if (id === '') continue;
    if (/\s/.test(id)) throw new ConfigError(`${file}:${String(index + 1)}: expected one finding id per line, got "${id}".`);
    entries.set(id, hash === -1 ? '' : raw.slice(hash + 1).trim());
  }
  return { file, entries };
}

/**
 * Load the ignore list. An explicit `--ignore` path must exist; without one, `.usertwinignore`
 * in the working directory is used when present, and no list is not an error.
 */
export async function loadIgnoreList(explicit: string | undefined, cwd = process.cwd()): Promise<IgnoreList | null> {
  const file = resolve(cwd, explicit ?? DEFAULT_IGNORE_FILE);
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch (error) {
    if (explicit === undefined && (error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw new ConfigError(`cannot read ignore file ${file}: ${error instanceof Error ? error.message : String(error)}`);
  }
  return parseIgnoreList(text, file);
}

export interface IgnoreResult<T> {
  kept: T[];
  ignored: T[];
  /** Entries that matched no finding: the problem was fixed, or the id was mistyped. */
  unmatched: string[];
}

export function applyIgnoreList<T extends { id: string }>(findings: readonly T[], list: IgnoreList | null): IgnoreResult<T> {
  if (list === null) return { kept: [...findings], ignored: [], unmatched: [] };
  const kept: T[] = [];
  const ignored: T[] = [];
  for (const finding of findings) (list.entries.has(finding.id) ? ignored : kept).push(finding);
  const seen = new Set(ignored.map((f) => f.id));
  return { kept, ignored, unmatched: [...list.entries.keys()].filter((id) => !seen.has(id)) };
}
