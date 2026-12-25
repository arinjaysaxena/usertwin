import { fileURLToPath } from 'node:url';
import type { Browser, Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { clearMarks, describeMarks, launchChromium, markElements, observe, serveStatic, type StaticServer } from '../src/index.js';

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

async function open(app: string, viewport = { width: 1280, height: 800 }): Promise<Page> {
  const page = await browser.newPage({ viewport });
  await page.goto(`${server.url}/${app}/`);
  return page;
}

describe('set-of-marks', () => {
  it('numbers visible controls in document order with role, accessible name and state', async () => {
    const page = await open('disabled-button');
    const { marks } = await markElements(page);
    expect(marks.map((m) => [m.mark, m.role, m.name])).toEqual([
      [0, 'textbox', 'Full name'],
      [1, 'textbox', 'Card number'],
      [2, 'checkbox', 'I accept the terms'],
      [3, 'button', 'Continue'],
    ]);
    expect(marks[3]?.state.disabled).toBe(true);
    expect(marks[2]?.state.checked).toBe(false);
    await page.close();
  });

  it('reports state changes and field values on the next scan', async () => {
    const page = await open('disabled-button');
    await page.fill('#name', 'Ada Lovelace');
    await page.check('#terms');
    const { marks } = await markElements(page);
    expect(marks[0]?.state.value).toBe('Ada Lovelace');
    expect(marks[2]?.state.checked).toBe(true);
    expect(marks[3]?.state.disabled).toBeUndefined();
    await page.close();
  });

  it('keeps below-the-fold controls out of the marks and counts them as offscreen', async () => {
    const page = await open('below-fold', { width: 390, height: 844 });
    const scan = await markElements(page);
    expect(scan.marks).toHaveLength(0);
    expect(scan.offscreen).toBe(1);
    expect(scan.scroll.maxY).toBeGreaterThan(1000);

    await page.mouse.wheel(0, 4000);
    await page.waitForFunction(() => window.scrollY > 1000);
    const after = await markElements(page);
    expect(after.marks.map((m) => m.name)).toEqual(['Invite a teammate']);
    expect(after.offscreen).toBe(0);
    await page.close();
  });

  it('builds stable selectors from ids and data attributes', async () => {
    const page = await open('below-fold');
    await page.evaluate(() => {
      window.scrollTo(0, document.documentElement.scrollHeight);
    });
    const { marks } = await markElements(page);
    expect(marks[0]?.selector).toBe('button#invite');
    expect(await page.locator(marks[0]?.selector ?? '').count()).toBe(1);
    await page.close();
  });

  it('draws one overlay box per mark and clearMarks removes it', async () => {
    const page = await open('disabled-button');
    await markElements(page, { drawMarks: true });
    expect(await page.locator('#__usertwin_marks__ > div').count()).toBe(4);
    await clearMarks(page);
    expect(await page.locator('#__usertwin_marks__').count()).toBe(0);
    await page.close();
  });

  it('caps the number of marks and counts the rest as offscreen', async () => {
    const page = await open('disabled-button');
    const scan = await markElements(page, { maxMarks: 2 });
    expect(scan.marks).toHaveLength(2);
    expect(scan.offscreen).toBe(2);
    await page.close();
  });
});

describe('observe', () => {
  it('returns a marked PNG screenshot, the aria snapshot and a clean page afterwards', async () => {
    const page = await open('disabled-button');
    const obs = await observe(page);
    expect(obs.title).toBe('Checkout');
    expect(obs.url).toBe(`${server.url}/disabled-button/`);
    expect(obs.screenshot.subarray(0, 4).toString('hex')).toBe('89504e47');
    expect(obs.aria).toContain('button "Continue"');
    expect(obs.aria).toContain('textbox "Full name"');
    expect(obs.viewport).toEqual({ width: 1280, height: 800 });
    expect(await page.locator('#__usertwin_marks__').count()).toBe(0);
    await page.close();
  });

  it('draws the overlay into the screenshot only when asked', async () => {
    const page = await open('disabled-button');
    const marked = await observe(page, { drawMarks: true });
    const plain = await observe(page, { drawMarks: false });
    expect(marked.screenshot.equals(plain.screenshot)).toBe(false);
    await page.close();
  });

  it('formats marks as compact lines for the model', async () => {
    const page = await open('disabled-button');
    const { marks } = await observe(page);
    expect(describeMarks(marks)).toBe(
      [
        '[0] textbox "Full name"',
        '[1] textbox "Card number"',
        '[2] checkbox "I accept the terms" (unchecked)',
        '[3] button "Continue" (disabled)',
      ].join('\n'),
    );
    await page.close();
  });
});

describe('new-window links', () => {
  it('flags links that ask for a new window, in any letter case, and no other element', async () => {
    const page = await browser.newPage();
    await page.setContent(
      '<a href="/a" target="_blank">A</a><a href="/b" target=" _BLANK ">B</a><a href="/c" target="_self">C</a><a href="/d">D</a><button target="_blank">E</button>',
    );
    const { marks } = await markElements(page);
    await page.close();
    expect(marks.map((m) => m.newWindow)).toEqual([true, true, undefined, undefined, undefined]);
  });
});

describe('text contrast of marks', () => {
  async function measure(html: string) {
    const page = await browser.newPage();
    await page.setContent(html);
    const { marks } = await markElements(page);
    await page.close();
    return marks;
  }

  it('measures text against its own and its ancestors\' backgrounds', async () => {
    const marks = await measure(
      '<button style="color:#fff;background:#000">Black</button>' +
        '<div style="background:#ffffff"><button style="color:#777;background:transparent">Grey</button></div>' +
        '<div style="background:#000"><button style="color:#000;background:transparent">Same</button></div>',
    );
    expect(marks[0]?.contrast).toBe(21);
    expect(marks[1]?.contrast).toBeCloseTo(4.47, 1);
    expect(marks[2]?.contrast).toBe(1);
  });

  it('blends translucent colours and opacity, and defaults the page to white', async () => {
    const marks = await measure(
      '<button style="color:#000;background:transparent;opacity:.5">Faint</button>' +
        '<button style="color:rgba(0,0,0,.5);background:#fff">Half</button>',
    );
    expect(marks[0]?.contrast).toBeGreaterThan(3.9);
    expect(marks[0]?.contrast).toBeLessThan(4.3);
    expect(marks[1]?.contrast).toBeCloseTo(marks[0]?.contrast ?? 0, 0);
  });

  it('says nothing when it cannot know: images, gradients, empty and non-text controls', async () => {
    const marks = await measure(
      '<button style="color:#fff;background-image:linear-gradient(red,blue)">Grad</button>' +
        '<input aria-label="Empty"><input type="checkbox" aria-label="Tick"><button aria-label="Icon"></button>',
    );
    expect(marks.map((m) => m.contrast)).toEqual([undefined, undefined, undefined, undefined]);
  });

  it('marks large text: 24px, or 18.66px bold', async () => {
    const marks = await measure(
      '<button style="font-size:24px">A</button><button style="font-size:19px;font-weight:700">B</button><button style="font-size:19px">C</button>',
    );
    expect(marks.map((m) => m.largeText)).toEqual([true, true, undefined]);
  });
});
