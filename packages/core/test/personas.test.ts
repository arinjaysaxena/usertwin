import { describe, expect, it } from 'vitest';
import { getPersona, listPersonas, parsePersonaList, personaSchema } from '../src/index.js';

describe('personas', () => {
  it('ships built-in personas that satisfy the schema', () => {
    const all = listPersonas();
    expect(all.map((p) => p.id)).toEqual(['novice', 'skimmer', 'low-vision', 'mobile-impatient']);
    for (const p of all) expect(personaSchema.safeParse(p).success).toBe(true);
  });

  it('models device, network and vision per persona', () => {
    const mobile = getPersona('mobile-impatient');
    expect(mobile.device.touch).toBe(true);
    expect(mobile.device.viewport.width).toBeLessThan(500);
    expect(mobile.network).toBe('slow-3g');
    expect(getPersona('low-vision').vision).toBe('low');
  });

  it('rejects unknown ids and lists the options', () => {
    expect(() => getPersona('nope')).toThrow(/Available: novice, skimmer, low-vision, mobile-impatient/);
  });

  it('parses a comma list, de-duplicating and trimming', () => {
    expect(parsePersonaList(' novice, low-vision ,novice').map((p) => p.id)).toEqual(['novice', 'low-vision']);
    expect(() => parsePersonaList(' , ')).toThrow(/at least one/);
  });

  it('schema rejects malformed personas', () => {
    const bad = { ...getPersona('novice'), id: 'Bad Id', traits: ['one'] };
    expect(personaSchema.safeParse(bad).success).toBe(false);
  });
});
