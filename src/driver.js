// Browser driver contract + Playwright implementation.
//
// A driver exposes:
//   goto(url)            -> void
//   observe()            -> { url, title, screenshot (base64 png), elements: [{ id, tag, text, box:{x,y,w,h} }] }
//   click(id)            -> { x, y }   page coordinates of the click
//   type(id, text)       -> { x, y }
//   scroll(direction)    -> void
//   back()               -> void
//   wait(ms)             -> void
//   close()              -> void

const INTERACTIVE =
  'a[href],button,input:not([type=hidden]),select,textarea,summary,[role=button],[role=link],[role=tab],[role=menuitem],[onclick]';

/** Launch a real Chromium through Playwright (an optional peer dependency). */
export async function createPlaywrightDriver({ headless = true, viewport = { width: 1280, height: 800 } } = {}) {
  let chromium;
  try {
    ({ chromium } = await import('playwright'));
  } catch {
    throw new Error('Playwright is not installed. Run: npm i playwright && npx playwright install chromium');
  }
  const browser = await chromium.launch({ headless });
  const page = await browser.newPage({ viewport });
  let handles = [];

  async function centre(id) {
    const handle = handles[id];
    if (!handle) throw new Error(`No element with id ${id} on the current page.`);
    const box = await handle.boundingBox();
    if (!box) throw new Error(`Element ${id} is not visible.`);
    return { handle, x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) };
  }

  return {
    async goto(url) {
      await page.goto(url, { waitUntil: 'domcontentloaded' });
    },
    async observe() {
      const all = await page.$$(INTERACTIVE);
      handles = [];
      const elements = [];
      for (const handle of all) {
        const box = await handle.boundingBox();
        if (!box || box.width < 2 || box.height < 2) continue;
        if (box.y > viewport.height * 3) break;
        const info = await handle.evaluate((el) => ({
          tag: el.tagName.toLowerCase(),
          text: (el.innerText || el.value || el.getAttribute('aria-label') || el.getAttribute('placeholder') || el.title || '')
            .trim()
            .replace(/\s+/g, ' ')
            .slice(0, 80),
        }));
        elements.push({
          id: handles.length,
          ...info,
          box: { x: Math.round(box.x), y: Math.round(box.y), w: Math.round(box.width), h: Math.round(box.height) },
        });
        handles.push(handle);
      }
      const shot = await page.screenshot({ type: 'png' });
      return { url: page.url(), title: await page.title(), screenshot: shot.toString('base64'), elements };
    },
    async click(id) {
      const { handle, x, y } = await centre(id);
      await handle.click({ timeout: 3000 });
      return { x, y };
    },
    async type(id, text) {
      const { handle, x, y } = await centre(id);
      await handle.fill(text, { timeout: 3000 });
      return { x, y };
    },
    async scroll(direction) {
      await page.mouse.wheel(0, direction === 'up' ? -600 : 600);
    },
    async back() {
      await page.goBack({ waitUntil: 'domcontentloaded' });
    },
    async wait(ms) {
      await page.waitForTimeout(ms);
    },
    async close() {
      await browser.close();
    },
  };
}
