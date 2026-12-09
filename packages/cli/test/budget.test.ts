import { describe, expect, it } from 'vitest';
import { ConfigError, ScriptedModel, getPersona, imagePart } from '@usertwin/core';
import { estimateMessageTokens, estimateRun, formatEstimate, meterLlm, priceFromEnv } from '../src/index.js';

const novice = getPersona('novice');

describe('estimateRun', () => {
  it('bounds each session by min(max-steps, persona patience)', () => {
    const e = estimateRun([novice], [2], 100, { inputPerMillion: 0, outputPerMillion: 0 });
    expect(e.maxSteps).toBe(2 * novice.patience);
    const small = estimateRun([novice], [2], 3, { inputPerMillion: 0, outputPerMillion: 0 });
    expect(small.maxSteps).toBe(6);
  });

  it('prices the estimate per million tokens and says so when unpriced', () => {
    const unpriced = estimateRun([novice], [1], 5, { inputPerMillion: 0, outputPerMillion: 0 });
    expect(unpriced.cost).toBeUndefined();
    expect(formatEstimate(unpriced)).toContain('cost is unknown');
    const priced = estimateRun([novice], [1], 5, { inputPerMillion: 1, outputPerMillion: 2 });
    expect(priced.cost).toBeCloseTo((priced.inputTokens + 2 * priced.outputTokens) / 1_000_000);
    expect(formatEstimate(priced)).toMatch(/up to 0\.\d\d$/);
  });
});

describe('priceFromEnv', () => {
  it('reads both prices and rejects junk', () => {
    expect(priceFromEnv({ USERTWIN_PRICE_INPUT: '0.5', USERTWIN_PRICE_OUTPUT: '1.5' })).toEqual({ inputPerMillion: 0.5, outputPerMillion: 1.5 });
    expect(priceFromEnv({})).toEqual({ inputPerMillion: 0, outputPerMillion: 0 });
    expect(() => priceFromEnv({ USERTWIN_PRICE_INPUT: '-1' })).toThrow(ConfigError);
  });
});

describe('meterLlm', () => {
  it('counts text and images on the way in and the reply on the way out', async () => {
    const messages = [{ role: 'user' as const, content: [{ type: 'text' as const, text: 'x'.repeat(400) }, imagePart('AAAA')] }];
    expect(estimateMessageTokens(messages)).toBe(100 + 1200);
    const meter = meterLlm(new ScriptedModel([{ action: 'wait', think_aloud: 'hm' }]));
    await meter.llm.chat(messages);
    const u = meter.usage();
    expect(u.calls).toBe(1);
    expect(u.input).toBe(1300);
    expect(u.output).toBeGreaterThan(0);
    expect(u.total).toBe(u.input + u.output);
  });
});
