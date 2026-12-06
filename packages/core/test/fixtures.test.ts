import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadFixtureManifests, meetsAA, serveStatic, type FixtureManifest, type StaticServer } from '../src/index.js';

const APPS = fileURLToPath(new URL('../../../test/apps/', import.meta.url));

let server: StaticServer;
let manifests: FixtureManifest[];
beforeAll(async () => {
  server = await serveStatic(APPS);
  manifests = await loadFixtureManifests(APPS);
});
afterAll(async () => {
  await server.close();
});

describe('fixture apps', () => {
  it('cover the four deliberate flaw kinds', () => {
    expect(manifests.map((m) => m.app)).toEqual(['below-fold', 'disabled-button', 'late-password', 'low-contrast']);
    expect(manifests.flatMap((m) => m.flaws.map((f) => f.kind)).sort()).toEqual([
      'below-the-fold',
      'late-validation',
      'low-contrast',
      'unexplained-disabled',
    ]);
  });

  it('serve each app over HTTP with its flaw element marked exactly once', async () => {
    for (const m of manifests) {
      const res = await fetch(`${server.url}/${m.app}/`);
      expect(res.status, m.app).toBe(200);
      const html = await res.text();
      for (const flaw of m.flaws) {
        const marks = html.split(`data-flaw="${flaw.id}"`).length - 1;
        expect(marks, `${m.app}:${flaw.id}`).toBe(1);
      }
    }
  });

  it('have a low-contrast flaw whose declared colours really fail WCAG AA and match the page CSS', async () => {
    const m = manifests.find((x) => x.app === 'low-contrast');
    const colors = m?.flaws[0]?.colors;
    expect(colors).toBeDefined();
    if (!colors) return;
    expect(meetsAA(colors.foreground, colors.background)).toBe(false);
    const html = await readFile(join(APPS, 'low-contrast/index.html'), 'utf8');
    expect(html).toContain(colors.foreground);
  });

  it('give the below-the-fold CTA enough content above it to need scrolling on a phone', async () => {
    const html = await readFile(join(APPS, 'below-fold/index.html'), 'utf8');
    const before = html.slice(0, html.indexOf('data-flaw="below-fold-cta"'));
    const tallHeight = [...before.matchAll(/section class="tall"/g)].length * 560;
    expect(tallHeight).toBeGreaterThan(844 * 1.5);
  });

  it('rejects a manifest whose app name does not match its directory', async () => {
    const root = await mkdtemp(join(tmpdir(), 'ut-fix-'));
    await mkdir(join(root, 'a'));
    await writeFile(
      join(root, 'a', 'flaws.json'),
      JSON.stringify({ app: 'b', task: 't', flaws: [{ id: 'x', kind: 'low-contrast', description: 'd', expectedSignals: ['dwell'] }] }),
    );
    await expect(loadFixtureManifests(root)).rejects.toThrow(/declares app "b"/);
  });
});
