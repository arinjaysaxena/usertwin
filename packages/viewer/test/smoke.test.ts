// @vitest-environment node
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { embedReport, launchChromium, type Trajectory } from '@usertwin/core';
import type { Browser } from 'playwright';
import { build } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const none = { kind: 'none' as const, evidence: { urlBefore: '', urlAfter: '', navigations: 0, mutations: 0, inputEvents: 0, requests: 0, hashDistance: 0, scrollBefore: 0, scrollAfter: 0, newMessages: [] }, messages: [] };

function stuck(id: string, persona: string): Trajectory {
  const step = (index: number) => ({
    index,
    url: 'http://localhost/checkout',
    title: 'Checkout',
    screenshot: `${id}/step-${String(index)}.png`,
    viewport: { width: 640, height: 400 },
    scrollY: 0,
    marks: [{ mark: 1, tag: 'button', role: 'button', name: 'Pay', state: {}, box: { x: 300, y: 200, w: 80, h: 30 }, selector: '#pay' }],
    action: { action: 'click' as const, mark: 1, think_aloud: 'Pay does nothing, why?' },
    outcome: { ok: true, detail: 'clicked [1]', point: { x: 340, y: 215 } },
    effect: none,
    stateHash: 'h',
    startedAt: '2026-12-01T10:00:00.000Z',
    durationMs: 400,
  });
  return {
    version: 1,
    id,
    task: 'Buy the plan',
    startUrl: 'http://localhost/checkout',
    persona,
    startedAt: '2026-12-01T10:00:00.000Z',
    finishedAt: '2026-12-01T10:00:03.000Z',
    status: 'gave_up',
    endReason: 'Pay does nothing',
    steps: [step(0), step(1)],
  };
}

let dir = '';
let browser: Browser;
let reportFile = '';

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'usertwin-report-'));
  await build({ root: new URL('..', import.meta.url).pathname, logLevel: 'silent', build: { outDir: join(dir, 'dist'), emptyOutDir: true } });
  const sessions = [stuck('s1', 'novice'), stuck('s2', 'low-vision')];
  const assets = Object.fromEntries(sessions.flatMap((s) => s.steps.map((st) => [st.screenshot, PNG])));
  reportFile = join(dir, 'report.html');
  await writeFile(reportFile, embedReport(await readFile(join(dir, 'dist', 'index.html'), 'utf8'), sessions, assets));
  browser = await launchChromium();
}, 60_000);

afterAll(async () => {
  await browser.close();
  await rm(dir, { recursive: true, force: true });
});

describe('built report', () => {
  it('is a single HTML file', async () => {
    expect(await readdir(join(dir, 'dist'))).toEqual(['index.html']);
  });

  it('opens offline from disk and shows sessions, findings, comparison and the step', async () => {
    const page = await browser.newPage();
    const requested: string[] = [];
    const problems: string[] = [];
    page.on('request', (r) => requested.push(r.url()));
    page.on('pageerror', (e) => problems.push(e.message));
    page.on('console', (m) => {
      if (m.type() === 'error') problems.push(m.text());
    });
    await page.goto(pathToFileURL(reportFile).href);

    await page.getByRole('heading', { name: 'usertwin report' }).waitFor();
    await expect(page.getByText('2 sessions · 0 completed · 2 did not').isVisible()).resolves.toBe(true);
    await expect(page.getByRole('region', { name: 'Persona comparison' }).isVisible()).resolves.toBe(true);
    const findings = page.getByRole('region', { name: 'Findings' });
    await expect(findings.getByText('HIGH').first().isVisible()).resolves.toBe(true);

    await findings.getByRole('button', { name: 's2 step 2' }).first().click();
    const session = page.getByRole('region', { name: 'Session s2' });
    await expect(session.getByLabel('Step 2').isVisible()).resolves.toBe(true);
    const img = session.getByRole('img');
    expect(await img.getAttribute('src')).toBe(PNG);
    expect(await img.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBe(1);

    await session.getByLabel(/Click heatmap/).check();
    expect(await session.locator('[data-testid="heatmap"] circle[data-dead="true"]').count()).toBe(4);
    await session.getByRole('button', { name: 'Play session' }).click();
    await page.getByRole('button', { name: 'Pause' }).or(page.getByRole('button', { name: 'Play session' })).first().waitFor();

    expect(problems).toEqual([]);
    expect(requested.filter((u) => !u.startsWith('file:') && !u.startsWith('data:'))).toEqual([]);
    await page.close();
  }, 30_000);
});
