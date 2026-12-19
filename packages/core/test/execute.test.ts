import { fileURLToPath } from 'node:url';
import type { Browser, Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { actionSchema, executeAction, launchChromium, markElements, serveStatic, type Action, type StaticServer } from '../src/index.js';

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

async function openApp(app: string, viewport = { width: 1280, height: 800 }): Promise<Page> {
  const page = await browser.newPage({ viewport });
  await page.goto(`${server.url}/${app}/`);
  return page;
}

async function openHtml(html: string): Promise<Page> {
  const page = await browser.newPage();
  await page.setContent(html);
  return page;
}

describe('executeAction', () => {
  it('clicks a marked element with a real pointer event', async () => {
    const page = await openHtml('<button id="b" onclick="document.title=\'clicked\'">Go</button>');
    await markElements(page);
    const out = await executeAction(page, act({ action: 'click', mark: 0 }));
    expect(out).toMatchObject({ ok: true, kind: 'interaction' });
    expect(await page.title()).toBe('clicked');
    await page.close();
  });

  it('lands the click on whatever covers the element, like a person would', async () => {
    const page = await openHtml(
      '<button id="b" style="position:absolute;left:0;top:0;width:100px;height:40px" onclick="document.title=\'button\'">Go</button>' +
        '<div style="position:absolute;left:0;top:0;width:100px;height:40px" onclick="document.title=\'cover\'"></div>',
    );
    await markElements(page);
    await executeAction(page, act({ action: 'click', mark: 0 }));
    expect(await page.title()).toBe('cover');
    await page.close();
  });

  it('clicking a disabled button succeeds as an action but changes nothing', async () => {
    const page = await openApp('disabled-button');
    const { marks } = await markElements(page);
    const continueMark = marks.find((m) => m.name === 'Continue')?.mark ?? -1;
    const out = await executeAction(page, act({ action: 'click', mark: continueMark }));
    expect(out.ok).toBe(true);
    expect(page.url()).toBe(`${server.url}/disabled-button/`);
    await page.close();
  });

  it('taps instead of clicking for touch personas', async () => {
    const page = await browser.newPage({ hasTouch: true, viewport: { width: 390, height: 844 } });
    await page.setContent('<button onpointerdown="document.title=event.pointerType">Go</button>');
    await markElements(page);
    await executeAction(page, act({ action: 'click', mark: 0 }), { touch: true });
    expect(await page.title()).toBe('touch');
    await page.close();
  });

  it('types into a field, replacing the previous value', async () => {
    const page = await openApp('disabled-button');
    await page.fill('#name', 'old value');
    await markElements(page);
    const out = await executeAction(page, act({ action: 'type', mark: 0, text: 'Ada Lovelace' }));
    expect(out).toMatchObject({ ok: true });
    expect(await page.inputValue('#name')).toBe('Ada Lovelace');
    await page.close();
  });

  it('a trailing newline presses Enter and submits the form', async () => {
    const page = await openHtml('<form onsubmit="document.title=\'sent\';return false"><input aria-label="Q"></form>');
    await markElements(page);
    await executeAction(page, act({ action: 'type', mark: 0, text: 'hello\n' }));
    expect(await page.title()).toBe('sent');
    await page.close();
  });

  it('refuses to type into something that is not a text field', async () => {
    const page = await openHtml('<button>Go</button>');
    await markElements(page);
    const out = await executeAction(page, act({ action: 'type', mark: 0, text: 'x' }));
    expect(out).toEqual({ ok: false, kind: 'invalid', detail: 'element [0] is not a text field' });
    await page.close();
  });

  it('selects an option by label or value, case-insensitively', async () => {
    const page = await openHtml('<select aria-label="Plan"><option value="f">Free</option><option value="p">Pro plan</option><option value="x" disabled>Gone</option></select>');
    await markElements(page);
    const byLabel = await executeAction(page, act({ action: 'select', mark: 0, option: 'pro PLAN' }));
    expect(byLabel).toMatchObject({ ok: true });
    expect(await page.inputValue('select')).toBe('p');
    await executeAction(page, act({ action: 'select', mark: 0, option: 'f' }));
    expect(await page.inputValue('select')).toBe('f');
    await page.close();
  });

  it('lists the available choices when an option does not exist', async () => {
    const page = await openHtml('<select aria-label="Plan"><option>Free</option><option>Pro</option></select>');
    await markElements(page);
    const out = await executeAction(page, act({ action: 'select', mark: 0, option: 'Enterprise' }));
    expect(out).toEqual({ ok: false, kind: 'invalid', detail: 'no option "Enterprise" in [0]; choices: "Free", "Pro"' });
    await page.close();
  });

  it('reports a stale or unknown mark without touching the page', async () => {
    const page = await openHtml('<button>Go</button>');
    await markElements(page);
    const unknown = await executeAction(page, act({ action: 'click', mark: 7 }));
    expect(unknown).toMatchObject({ ok: false, kind: 'invalid' });
    await page.evaluate(() => document.querySelector('button')?.remove());
    const stale = await executeAction(page, act({ action: 'click', mark: 0 }));
    expect(stale.ok).toBe(false);
    expect(stale.detail).toContain('no element [0]');
    await page.close();
  });

  it('scrolls and reports how far the page really moved', async () => {
    const page = await openApp('below-fold', { width: 1280, height: 600 });
    const down = await executeAction(page, act({ action: 'scroll', direction: 'down', amount: 500 }));
    expect(down).toMatchObject({ ok: true, kind: 'scroll', scrollY: { before: 0, after: 500 } });
    const up = await executeAction(page, act({ action: 'scroll', direction: 'up', amount: 5000 }));
    expect(up).toMatchObject({ kind: 'scroll', scrollY: { before: 500, after: 0 } });
    const stuck = await executeAction(page, act({ action: 'scroll', direction: 'up' }));
    expect(stuck).toMatchObject({ kind: 'scroll', scrollY: { before: 0, after: 0 } });
    await page.close();
  });

  it('goes back through history and says so when there is nothing to go back to', async () => {
    const page = await openHtml('<a href="#next">next</a>');
    const none = await executeAction(page, act({ action: 'back' }));
    expect(none).toMatchObject({ ok: false, detail: 'there is no earlier page to go back to' });
    await page.goto(`${server.url}/below-fold/`);
    await page.goto(`${server.url}/disabled-button/`);
    const out = await executeAction(page, act({ action: 'back' }));
    expect(out).toMatchObject({ ok: true });
    expect(page.url()).toBe(`${server.url}/below-fold/`);
    await page.close();
  });

  it('wait pauses and the terminal actions never touch the browser', async () => {
    const page = await openHtml('<p>hi</p>');
    const t0 = Date.now();
    expect(await executeAction(page, act({ action: 'wait' }), { waitMs: 60 })).toMatchObject({ ok: true });
    expect(Date.now() - t0).toBeGreaterThanOrEqual(50);
    expect(await executeAction(page, act({ action: 'done', summary: 'finished' }))).toEqual({ ok: true, kind: 'terminal', status: 'done', detail: 'finished' });
    expect(await executeAction(page, act({ action: 'give_up', reason: 'lost' }))).toEqual({ ok: true, kind: 'terminal', status: 'give_up', detail: 'lost' });
    await page.close();
  });

  describe('keyboard-only', () => {
    const keyboard = { keyboard: true };

    it('reaches a control with Tab, reports the presses and sends no pointer events', async () => {
      const page = await openHtml(
        '<a href="#a">One</a><a href="#b">Two</a><button id="go" onclick="document.title=\'go\'" onpointerdown="document.title=\'pointer\'">Go</button>',
      );
      await markElements(page);
      const out = await executeAction(page, act({ action: 'click', mark: 2 }), keyboard);
      expect(out).toMatchObject({ ok: true, kind: 'interaction', detail: 'pressed a key on [2] after 3 Tab presses' });
      expect(await page.title()).toBe('go');
      await page.close();
    });

    it('starts from the top of the page every time, wherever focus was before', async () => {
      const page = await openHtml('<button id="a">A</button><button id="b">B</button>');
      await markElements(page);
      await page.focus('#b');
      const out = await executeAction(page, act({ action: 'click', mark: 1 }), keyboard);
      expect(out).toMatchObject({ ok: true, detail: 'pressed a key on [1] after 2 Tab presses' });
      await page.close();
    });

    it('refuses an element that cannot take focus: a click handler on a div is out of reach', async () => {
      const page = await openHtml('<button>Ok</button><div id="d" style="cursor:pointer;padding:8px" onclick="document.title=\'div\'">Buy now</div>');
      const { marks } = await markElements(page);
      const target = marks.find((m) => m.name === 'Buy now')?.mark ?? -1;
      expect(target).toBeGreaterThanOrEqual(0);
      const out = await executeAction(page, act({ action: 'click', mark: target }), keyboard);
      expect(out).toEqual({ ok: false, kind: 'invalid', detail: `element [${String(target)}] cannot be reached with the keyboard: it is not focusable` });
      expect(await page.title()).toBe('');
      await page.close();
    });

    it('uses Space for a checkbox and Enter for a link', async () => {
      const page = await openHtml('<input id="c" type="checkbox"><a href="#next" id="l">Next</a>');
      await markElements(page);
      expect(await executeAction(page, act({ action: 'click', mark: 0 }), keyboard)).toMatchObject({ ok: true });
      expect(await page.isChecked('#c')).toBe(true);
      expect(await executeAction(page, act({ action: 'click', mark: 1 }), keyboard)).toMatchObject({ ok: true });
      expect(page.url()).toContain('#next');
      await page.close();
    });

    it('gives up on a control that Tab never lands on, such as behind a focus trap', async () => {
      const page = await openHtml(
        '<button id="trap">Trap</button><button id="out">Out</button>' +
          '<script>document.getElementById("out").tabIndex = 0;' +
          'document.addEventListener("focusin", function (e) { if (e.target.id === "out") document.getElementById("trap").focus(); });</script>',
      );
      await markElements(page);
      const out = await executeAction(page, act({ action: 'click', mark: 1 }), keyboard);
      expect(out).toMatchObject({ ok: false, kind: 'invalid' });
      expect(out.detail).toMatch(/could not be reached with the Tab key after \d+ presses/);
      await page.close();
    });

    it('types by moving focus with Tab instead of clicking', async () => {
      const page = await openHtml('<input id="a"><input id="b" onpointerdown="document.title=\'pointer\'">');
      await markElements(page);
      const out = await executeAction(page, act({ action: 'type', mark: 1, text: 'Ada' }), keyboard);
      expect(out).toMatchObject({ ok: true, detail: 'typed into [1]' });
      expect(out).not.toHaveProperty('point');
      expect(await page.inputValue('#b')).toBe('Ada');
      expect(await page.title()).toBe('');
      await page.close();
    });

    it('measures whether focus is visible: a default ring, a custom outline and a background change all count', async () => {
      const page = await openHtml(
        '<style>#c{outline:none}#c:focus{outline:2px solid red}#d{outline:none}#d:focus{background:yellow}#e{outline:none;transition:background .2s}#e:focus{background:#0a0}</style>' +
          '<button id="a">Default</button><button id="c">Custom</button><button id="d">Bg</button><button id="e">Fade</button>',
      );
      await markElements(page);
      for (const mark of [0, 1, 2, 3]) {
        expect(await executeAction(page, act({ action: 'click', mark }), keyboard)).toMatchObject({ ok: true, focusVisible: true });
      }
      await page.close();
    });

    it('reports a control whose focus indicator was removed, for clicks, typing and selects', async () => {
      const page = await openHtml(
        '<style>button,input,select{outline:none;box-shadow:none}</style><button>Go</button><input aria-label="Name"><select aria-label="Pick"><option>a</option></select>',
      );
      await markElements(page);
      expect(await executeAction(page, act({ action: 'click', mark: 0 }), keyboard)).toMatchObject({ ok: true, focusVisible: false });
      expect(await executeAction(page, act({ action: 'type', mark: 1, text: 'x' }), keyboard)).toMatchObject({ ok: true, focusVisible: false });
      expect(await executeAction(page, act({ action: 'select', mark: 2, option: 'a' }), keyboard)).toMatchObject({ ok: true, focusVisible: false });
      await page.close();
    });

    it('says nothing about focus when the persona uses a pointer', async () => {
      const page = await openHtml('<style>button{outline:none}</style><button>Go</button>');
      await markElements(page);
      expect(await executeAction(page, act({ action: 'click', mark: 0 }))).not.toHaveProperty('focusVisible');
      await page.close();
    });

    it('does not reach a disabled control', async () => {
      const page = await openHtml('<button id="d" disabled>Off</button>');
      await markElements(page);
      const out = await executeAction(page, act({ action: 'click', mark: 0 }), keyboard);
      expect(out).toMatchObject({ ok: false, kind: 'invalid' });
      await page.close();
    });
  });
});
