import { describe, expect, it } from 'vitest';
import { contrastRatio, meetsAA, parseHex } from '../src/index.js';

describe('contrast', () => {
  it('computes the WCAG extremes', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(contrastRatio('#fff', '#fff')).toBeCloseTo(1, 5);
  });
  it('is symmetric and matches a known reference', () => {
    expect(contrastRatio('#777777', '#ffffff')).toBeCloseTo(4.48, 2);
    expect(contrastRatio('#ffffff', '#777777')).toBeCloseTo(4.48, 2);
  });
  it('applies the AA thresholds for normal and large text', () => {
    expect(meetsAA('#777777', '#ffffff')).toBe(false);
    expect(meetsAA('#777777', '#ffffff', true)).toBe(true);
  });
  it('parses short and long hex and rejects junk', () => {
    expect(parseHex('#abc')).toEqual([170, 187, 204]);
    expect(() => parseHex('blue')).toThrow(/Invalid hex/);
  });
});
