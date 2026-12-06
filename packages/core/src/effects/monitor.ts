import type { Page, Request } from 'playwright';
import { OVERLAY_ID } from '../browser/page-scripts.js';
import { classifyEffect, type Effect } from './classify.js';
import { EFFECT_KEY, installEffectProbe, readEffectProbe, resetEffectProbe, type ProbeReading } from './page-scripts.js';
import { hammingDistance, perceptualHash } from './phash.js';

export interface MonitorOptions {
  /** How long the page must be quiet before an action's effect is judged. */
  quietMs?: number;
  /** Upper bound on waiting for the page to settle. */
  maxSettleMs?: number;
}

interface Before {
  url: string;
  hash: string;
  reading: ProbeReading;
}

const COUNTED_RESOURCES = new Set(['document', 'xhr', 'fetch']);

/**
 * Watches one page and says what each action actually did. Call `begin()` just before the action and
 * `end()` after it; `end()` waits for DOM, network and navigation activity to go quiet, so a
 * slow response is attributed to the action that triggered it.
 */
export class EffectMonitor {
  private navigations = 0;
  private requests = 0;
  private pending = 0;
  private lastNetworkAt = 0;
  private before: Before | undefined;
  private readonly quietMs: number;
  private readonly maxSettleMs: number;
  private readonly listeners: (() => void)[] = [];

  private constructor(
    private readonly page: Page,
    options: MonitorOptions,
  ) {
    this.quietMs = options.quietMs ?? 200;
    this.maxSettleMs = options.maxSettleMs ?? 3000;
  }

  static async attach(page: Page, options: MonitorOptions = {}): Promise<EffectMonitor> {
    const monitor = new EffectMonitor(page, options);
    const args = { key: EFFECT_KEY, overlayId: OVERLAY_ID };
    await page.addInitScript(installEffectProbe, args);
    await page.evaluate(installEffectProbe, args);
    monitor.listen();
    return monitor;
  }

  private listen(): void {
    const { page } = this;
    const onNavigated = (frame: { parentFrame(): unknown }): void => {
      if (frame.parentFrame() === null) {
        this.navigations += 1;
        this.lastNetworkAt = Date.now();
      }
    };
    const onRequest = (req: Request): void => {
      if (!COUNTED_RESOURCES.has(req.resourceType())) return;
      this.requests += 1;
      this.pending += 1;
      this.lastNetworkAt = Date.now();
    };
    const onDone = (req: Request): void => {
      if (!COUNTED_RESOURCES.has(req.resourceType())) return;
      this.pending = Math.max(0, this.pending - 1);
      this.lastNetworkAt = Date.now();
    };
    page.on('framenavigated', onNavigated);
    page.on('request', onRequest);
    page.on('requestfinished', onDone);
    page.on('requestfailed', onDone);
    this.listeners.push(
      () => page.off('framenavigated', onNavigated),
      () => page.off('request', onRequest),
      () => page.off('requestfinished', onDone),
      () => page.off('requestfailed', onDone),
    );
  }

  dispose(): void {
    for (const off of this.listeners.splice(0)) off();
  }

  private async read(): Promise<ProbeReading> {
    // A navigation can destroy the execution context mid-read; retry once the new document is up.
    for (let attempt = 0; ; attempt++) {
      try {
        await this.page.evaluate(installEffectProbe, { key: EFFECT_KEY, overlayId: OVERLAY_ID });
        return await this.page.evaluate(readEffectProbe, EFFECT_KEY);
      } catch (error) {
        if (attempt >= 4) throw error;
        await this.page.waitForLoadState('domcontentloaded').catch(() => undefined);
      }
    }
  }

  private async hash(): Promise<string> {
    return perceptualHash(this.page, await this.page.screenshot({ type: 'png' }));
  }

  async begin(): Promise<void> {
    this.navigations = 0;
    this.requests = 0;
    // Screenshots briefly touch the DOM (caret styling), so hash first and only then zero the counters.
    const hash = await this.hash();
    await this.read();
    await this.page.evaluate(resetEffectProbe, EFFECT_KEY);
    this.before = { url: this.page.url(), hash, reading: await this.read() };
  }

  async end(): Promise<Effect> {
    const before = this.before;
    if (!before) throw new Error('EffectMonitor.end() called without begin()');
    const deadline = Date.now() + this.maxSettleMs;
    let reading = await this.read();
    for (;;) {
      const networkQuiet = this.pending === 0 && Date.now() - this.lastNetworkAt >= this.quietMs;
      if (networkQuiet && reading.quietForMs >= this.quietMs) break;
      if (Date.now() >= deadline) break;
      await this.page.waitForTimeout(50);
      reading = await this.read();
    }
    const after = await this.hash();
    const known = new Set(before.reading.messages);
    const evidence = {
      urlBefore: before.url,
      urlAfter: this.page.url(),
      navigations: this.navigations,
      mutations: reading.mutations,
      inputEvents: reading.inputEvents,
      requests: this.requests,
      hashDistance: hammingDistance(before.hash, after),
      scrollBefore: before.reading.scrollY,
      scrollAfter: reading.scrollY,
      newMessages: reading.messages.filter((m) => !known.has(m)),
    };
    this.before = undefined;
    return { kind: classifyEffect(evidence), evidence, messages: reading.messages };
  }
}
