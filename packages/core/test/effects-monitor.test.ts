import { fileURLToPath } from 'node:url';
import type { Browser, Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  EffectMonitor,
  actionSchema,
  executeAction,
  launchChromium,
  markElements,
  serveStatic,
  type Action,
  type Effect,
  type StaticServer,
} from '../src/index.js';

const APPS = fileURLToPath(new URL('../../../test/apps/', import.meta.url));

let server: StaticServer;
let browser: Browser;
beforeAll(async () => {
  server = await serveStatic(APPS);
  browser = await launchChromium();
});
afterAll(async () => {
  await browser.close();
  await server.close();
});

const act = (a: Record<string, unknown>): Action => actionSchema.parse({ think_aloud: 'ok', ...a });

interface Session {
  page: Page;
  monitor: EffectMonitor;
}

async function open(url: string, viewport = { width: 1280, height: 800 }): Promise<Session> {
  const page = await browser.newPage({ viewport });
  await page.goto(url);
  const monitor = await EffectMonitor.attach(page, { quietMs: 120, maxSettleMs: 2000 });
  return { page, monitor };
}

async function openHtml(html: string): Promise<Session> {
  const page = await browser.newPage();
  await page.setContent(html);
  const monitor = await EffectMonitor.attach(page, { quietMs: 120, maxSettleMs: 2000 });
  return { page, monitor };
}

/** Observe marks, run one action and report its effect. */
async function effectOf(s: Session, action: Action): Promise<Effect> {
  await markElements(s.page, { drawMarks: false });
  await s.monitor.begin();
  await executeAction(s.page, action, { waitMs: 50 });
  return s.monitor.end();
}

describe('EffectMonitor', () => {
  it('flags a click on a disabled button as having no effect', async () => {
    const s = await open(`${server.url}/disabled-button/`);
    const { marks } = await markElements(s.page, { drawMarks: false });
    const mark = marks.find((m) => m.name === 'Continue')?.mark ?? -1;
    const effect = await effectOf(s, act({ action: 'click', mark }));
    expect(effect.kind).toBe('none');
    await s.page.close();
  });

  it('sees the validation message that appears after a failed submit', async () => {
    const s = await open(`${server.url}/late-password/`);
    const { marks } = await markElements(s.page, { drawMarks: false });
    const submit = marks.find((m) => m.name === 'Create account')?.mark ?? -1;
    const first = await effectOf(s, act({ action: 'click', mark: submit }));
    expect(first.kind).toBe('validation');
    expect(first.evidence.newMessages).toEqual(['Password must be at least 12 characters and include a number and a symbol.']);
    // The same message is still on screen, so a second identical failure adds nothing new.
    const second = await effectOf(s, act({ action: 'click', mark: submit }));
    expect(second.evidence.newMessages).toEqual([]);
    expect(second.messages).toEqual(first.messages);
    await s.page.close();
  });

  it('classifies typing as input and a visible UI toggle as a DOM change', async () => {
    const s = await open(`${server.url}/late-password/`);
    const typed = await effectOf(s, act({ action: 'type', mark: 0, text: 'ada@example.com' }));
    expect(typed.kind).toBe('input');
    await s.page.close();

    const t = await openHtml('<button onclick="document.getElementById(\'m\').hidden=false">Open</button><div id="m" hidden>Menu</div>');
    expect((await effectOf(t, act({ action: 'click', mark: 0 }))).kind).toBe('dom-change');
    await t.page.close();
  });

  it('classifies scrolling and reports how far the page moved', async () => {
    const s = await open(`${server.url}/below-fold/`, { width: 1280, height: 600 });
    const effect = await effectOf(s, act({ action: 'scroll', direction: 'down', amount: 600 }));
    expect(effect.kind).toBe('scroll');
    expect(effect.evidence.scrollAfter - effect.evidence.scrollBefore).toBe(600);
    expect(effect.evidence.hashDistance).toBeGreaterThanOrEqual(0);
    await s.page.close();
  });

  it('classifies a click that only fires a request as network', async () => {
    const s = await open(`${server.url}/below-fold/`);
    await s.page.setContent('<button onclick="fetch(location.origin + \'/ping\').catch(()=>{})">Ping</button>');
    const effect = await effectOf(s, act({ action: 'click', mark: 0 }));
    expect(effect.kind).toBe('network');
    expect(effect.evidence.requests).toBeGreaterThanOrEqual(1);
    await s.page.close();
  });

  it('detects navigation, including a client-side URL change', async () => {
    const s = await openHtml('<a href="#next">Next</a><button onclick="history.pushState({}, \'\', \'/spa\')">Push</button>');
    const hashNav = await effectOf(s, act({ action: 'click', mark: 0 }));
    expect(hashNav.kind).toBe('navigation');
    expect(hashNav.evidence.urlAfter.endsWith('#next')).toBe(true);
    await s.page.close();

    const pushed = await open(`${server.url}/below-fold/`);
    await pushed.page.evaluate(() => {
      document.body.innerHTML = '<button onclick="history.pushState({}, \'\', \'/spa\')">Push</button>';
    });
    const effect = await effectOf(pushed, act({ action: 'click', mark: 0 }));
    expect(effect.kind).toBe('navigation');
    expect(effect.evidence.urlAfter.endsWith('/spa')).toBe(true);
    await pushed.page.close();
  });

  it('survives a full page load triggered by the action', async () => {
    const s = await open(`${server.url}/below-fold/`);
    await s.page.evaluate((target) => {
      document.body.innerHTML = `<a href="${target}">Other app</a>`;
    }, `${server.url}/disabled-button/`);
    const effect = await effectOf(s, act({ action: 'click', mark: 0 }));
    expect(effect.kind).toBe('navigation');
    expect(effect.evidence.urlAfter).toBe(`${server.url}/disabled-button/`);
    // The probe is re-installed in the new document, so the next action is monitored too.
    const next = await effectOf(s, act({ action: 'type', mark: 0, text: 'Ada' }));
    expect(next.kind).toBe('input');
    await s.page.close();
  });

  it('requires begin() before end()', async () => {
    const s = await openHtml('<p>x</p>');
    await expect(s.monitor.end()).rejects.toThrow('without begin()');
    s.monitor.dispose();
    await s.page.close();
  });
});
