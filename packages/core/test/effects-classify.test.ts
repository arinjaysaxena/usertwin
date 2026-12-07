import { describe, expect, it } from 'vitest';
import { HASH_HEIGHT, HASH_WIDTH, classifyEffect, differenceHash, hammingDistance, isDeadEffect, type EffectEvidence } from '../src/index.js';

const quiet: EffectEvidence = {
  urlBefore: 'http://x/a',
  urlAfter: 'http://x/a',
  navigations: 0,
  mutations: 0,
  inputEvents: 0,
  requests: 0,
  hashDistance: 0,
  scrollBefore: 0,
  scrollAfter: 0,
  newMessages: [],
};

describe('classifyEffect', () => {
  it('reports none when nothing observable happened', () => {
    expect(classifyEffect(quiet)).toBe('none');
    expect(isDeadEffect({ kind: classifyEffect(quiet) })).toBe(true);
  });

  it.each([
    ['a navigation event', { navigations: 1 }, 'navigation'],
    ['a changed URL (pushState or hash)', { urlAfter: 'http://x/a#b' }, 'navigation'],
    ['a new validation message', { newMessages: ['Required'] as string[], mutations: 3 }, 'validation'],
    ['DOM mutations', { mutations: 2 }, 'dom-change'],
    ['form input events', { inputEvents: 1 }, 'input'],
    ['an invisible request', { requests: 1 }, 'network'],
    ['scrolling alone', { scrollAfter: 400, hashDistance: 30 }, 'scroll'],
    ['a large visual change without DOM mutations', { hashDistance: 9 }, 'dom-change'],
  ] as const)('classifies %s', (_name, patch, expected) => {
    expect(classifyEffect({ ...quiet, ...patch, newMessages: [...(('newMessages' in patch ? patch.newMessages : []) as readonly string[])] })).toBe(expected);
  });

  it('ignores a tiny visual difference', () => {
    expect(classifyEffect({ ...quiet, hashDistance: 3 })).toBe('none');
  });

  it('lets navigation outrank everything and DOM change outrank scrolling', () => {
    expect(classifyEffect({ ...quiet, navigations: 1, newMessages: ['x'], mutations: 1 })).toBe('navigation');
    expect(classifyEffect({ ...quiet, mutations: 1, scrollAfter: 10 })).toBe('dom-change');
  });
});

describe('perceptual hash', () => {
  const size = HASH_WIDTH * HASH_HEIGHT;
  const flat = Array.from({ length: size }, () => 128);
  const gradient = Array.from({ length: size }, (_, i) => 255 - (i % HASH_WIDTH) * 28);

  it('is 16 hex digits and stable', () => {
    expect(differenceHash(flat)).toBe('0000000000000000');
    expect(differenceHash(gradient)).toBe('ffffffffffffffff');
    expect(differenceHash(gradient)).toBe(differenceHash([...gradient]));
  });

  it('rejects a thumbnail of the wrong size', () => {
    expect(() => differenceHash([1, 2, 3])).toThrow(RangeError);
  });

  it('counts differing bits', () => {
    expect(hammingDistance('0000000000000000', 'ffffffffffffffff')).toBe(64);
    expect(hammingDistance('0000000000000001', '0000000000000003')).toBe(1);
    expect(hammingDistance('abcdef0123456789', 'abcdef0123456789')).toBe(0);
    expect(() => hammingDistance('00', '11')).toThrow(RangeError);
  });
});
