import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  ConfigError,
  ScriptedModel,
  authorPersona,
  describePersona,
  getPersona,
  loadPersonaFile,
  parsePersonaList,
  validatePersona,
  type Persona,
} from '../src/index.js';

const tablet: Persona = {
  id: 'retired-teacher',
  name: 'Retired teacher on a tablet',
  description: 'Reads carefully on a tablet and dislikes small print.',
  patience: 12,
  traits: ['reads every label', 'distrusts pop-ups', 'taps slowly and deliberately'],
  device: { viewport: { width: 820, height: 1180 }, touch: true },
  network: 'none',
  vision: 'normal',
  techLiteracy: 'low',
  readingStyle: 'reads-everything',
  language: 'en',
};

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'usertwin-persona-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('validatePersona', () => {
  it('accepts a sound persona and returns it', () => {
    expect(validatePersona(tablet)).toEqual(tablet);
  });

  it('lists every problem with its path', () => {
    const bad = { ...tablet, patience: 500, traits: ['a', 'A', 'b'], language: 'English!' };
    let message = '';
    try {
      validatePersona(bad);
    } catch (e) {
      message = (e as Error).message;
    }
    expect(message).toMatch(/patience: patience must be between 3 and 40/);
    expect(message).toMatch(/traits: traits must be distinct/);
    expect(message).toMatch(/language: language must be a language tag/);
  });

  it('rejects a touch device with a desktop viewport and absurd sizes', () => {
    const wide = { ...tablet, device: { viewport: { width: 1920, height: 1080 }, touch: true } };
    expect(() => validatePersona(wide)).toThrow(/touch device cannot have a desktop-width viewport/);
    const tiny = { ...tablet, device: { viewport: { width: 50, height: 1180 }, touch: true } };
    expect(() => validatePersona(tiny)).toThrow(/device\.viewport\.width/);
  });

  it('accepts system preferences and rejects unknown ones', () => {
    const night = { ...tablet, preferences: { colorScheme: 'dark', reducedMotion: true } };
    expect(validatePersona(night)).toEqual(night);
    expect(() => validatePersona({ ...tablet, preferences: { colorScheme: 'sepia' } })).toThrow(/preferences\.colorScheme/);
    expect(() => validatePersona({ ...tablet, preferences: { fontSize: 20 } })).toThrow(/preferences/);
  });

  it('accepts a browser zoom and rejects one that leaves no room to lay the page out', () => {
    const zoomed = { ...tablet, preferences: { zoom: 2 } };
    expect(validatePersona(zoomed)).toEqual(zoomed);
    expect(() => validatePersona({ ...tablet, preferences: { zoom: 0.5 } })).toThrow(/preferences\.zoom/);
    expect(() => validatePersona({ ...tablet, preferences: { zoom: 6 } })).toThrow(/preferences\.zoom/);
    expect(() => validatePersona({ ...tablet, preferences: { zoom: 4 } })).toThrow(/narrower than 240 CSS pixels/);
  });

  it('accepts keyboard-only use on a desktop and refuses it on a touch device', () => {
    const typist = { ...tablet, device: { viewport: { width: 1280, height: 800 }, touch: false }, preferences: { keyboardOnly: true } };
    expect(validatePersona(typist)).toEqual(typist);
    expect(() => validatePersona({ ...tablet, preferences: { keyboardOnly: true } })).toThrow(/preferences\.keyboardOnly/);
    expect(() => validatePersona({ ...typist, preferences: { keyboardOnly: 'yes' } })).toThrow(/preferences/);
  });

  it('refuses ids that collide with built-ins or reserved ids', () => {
    expect(() => validatePersona({ ...tablet, id: 'novice' })).toThrow(/"novice" is already taken/);
    expect(() => validatePersona(tablet, { reservedIds: ['retired-teacher'] })).toThrow(/already taken/);
  });
});

describe('authorPersona', () => {
  it('turns a description into a validated persona, tolerating prose and fences', async () => {
    const model = new ScriptedModel([{ raw: `Here you go:\n\`\`\`json\n${JSON.stringify(tablet)}\n\`\`\`` }]);
    const persona = await authorPersona(model, 'a retired teacher on a tablet who dislikes small print');
    expect(persona).toEqual(tablet);
    const prompt = JSON.stringify(model.requests[0]);
    expect(prompt).toContain('retired teacher on a tablet');
    expect(prompt).toContain('readingStyle');
  });

  it('lets the model set preferences the description implies', async () => {
    const night = { ...tablet, preferences: { colorScheme: 'dark', highContrast: true } };
    const model = new ScriptedModel([{ raw: JSON.stringify(night) }]);
    const persona = await authorPersona(model, 'a night-shift nurse who always uses dark mode and high contrast');
    expect(persona.preferences).toEqual({ colorScheme: 'dark', highContrast: true });
    expect(JSON.stringify(model.requests[0])).toContain('highContrast');
  });

  it('feeds validation errors back and accepts the corrected answer', async () => {
    const model = new ScriptedModel([{ raw: JSON.stringify({ ...tablet, patience: 0 }) }, { raw: JSON.stringify(tablet) }]);
    const persona = await authorPersona(model, 'a retired teacher on a tablet');
    expect(persona.id).toBe('retired-teacher');
    const retry = model.requests[1]?.at(-1)?.content;
    expect(retry).toMatch(/rejected: .*patience/);
  });

  it('retries when the reply is not JSON at all', async () => {
    const model = new ScriptedModel([{ raw: 'I cannot do that' }, { raw: JSON.stringify(tablet) }]);
    await expect(authorPersona(model, 'a retired teacher on a tablet')).resolves.toMatchObject({ id: 'retired-teacher' });
    expect(model.requests[1]?.at(-1)?.content).toMatch(/not a JSON object/);
  });

  it('gives up with the last problem after the attempt limit', async () => {
    const model = new ScriptedModel([{ raw: 'no' }, { raw: 'still no' }]);
    const error = await authorPersona(model, 'a retired teacher on a tablet', { maxAttempts: 2 }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConfigError);
    expect((error as Error).message).toMatch(/after 2 attempts.*not a JSON object/);
    expect(model.remaining).toBe(0);
  });

  it('forces the requested id and rejects a taken one', async () => {
    const model = new ScriptedModel([{ raw: JSON.stringify({ ...tablet, id: 'whatever' }) }]);
    expect((await authorPersona(model, 'a retired teacher on a tablet', { id: 'grandma' })).id).toBe('grandma');
    const taken = new ScriptedModel([{ raw: JSON.stringify(tablet) }, { raw: JSON.stringify(tablet) }, { raw: JSON.stringify(tablet) }]);
    await expect(authorPersona(taken, 'a retired teacher on a tablet', { id: 'novice' })).rejects.toThrow(/"novice" is already taken/);
  });

  it('rejects descriptions that are too short or too long before calling the model', async () => {
    const model = new ScriptedModel([]);
    await expect(authorPersona(model, 'tablet')).rejects.toThrow(/at least a few words/);
    await expect(authorPersona(model, 'x'.repeat(601))).rejects.toThrow(/under 600 characters/);
    expect(model.requests).toHaveLength(0);
  });
});

describe('loadPersonaFile', () => {
  it('reads one persona or an array', async () => {
    const one = join(dir, 'one.json');
    const many = join(dir, 'many.json');
    await writeFile(one, JSON.stringify(tablet));
    await writeFile(many, JSON.stringify([tablet, { ...tablet, id: 'second' }]));
    expect(loadPersonaFile(one).map((p) => p.id)).toEqual(['retired-teacher']);
    expect(loadPersonaFile(many).map((p) => p.id)).toEqual(['retired-teacher', 'second']);
  });

  it('names the file and entry in errors', async () => {
    const file = join(dir, 'bad.json');
    await writeFile(file, JSON.stringify([tablet, { ...tablet, id: 'retired-teacher' }]));
    expect(() => loadPersonaFile(file)).toThrow(/bad\.json \(entry 2\).*already taken/);
    await writeFile(file, '{oops');
    expect(() => loadPersonaFile(file)).toThrow(/not valid JSON/);
    await writeFile(file, '[]');
    expect(() => loadPersonaFile(file)).toThrow(/is empty/);
    expect(() => loadPersonaFile(join(dir, 'missing.json'))).toThrow(/Cannot read persona file/);
  });
});

describe('custom personas in lists', () => {
  it('resolves custom ids next to built-ins and names both in the error', () => {
    expect(parsePersonaList('novice,retired-teacher', [tablet]).map((p) => p.id)).toEqual(['novice', 'retired-teacher']);
    expect(() => parsePersonaList('nope', [tablet])).toThrow(/Available: .*skimmer.*retired-teacher/);
    expect(getPersona('novice').id).toBe('novice');
  });

  it('describes a persona on one line', () => {
    expect(describePersona({ ...tablet, preferences: { colorScheme: 'dark', reducedMotion: true, highContrast: false } })).toBe(
      'retired-teacher - Retired teacher on a tablet (820x1180 touch, network none, vision normal, tech low, reads-everything, patience 12, dark mode, reduced motion)',
    );
    expect(describePersona({ ...tablet, preferences: { zoom: 2, highContrast: true } })).toBe(
      'retired-teacher - Retired teacher on a tablet (820x1180 touch, network none, vision normal, tech low, reads-everything, patience 12, high contrast, 200% zoom)',
    );
    expect(describePersona({ ...tablet, preferences: { keyboardOnly: true } })).toContain('patience 12, keyboard only)');
    expect(describePersona({ ...tablet, preferences: { keyboardOnly: false } })).toBe(describePersona(tablet));
    expect(describePersona({ ...tablet, preferences: { zoom: 1 } })).toBe(describePersona(tablet));
    expect(describePersona(tablet)).toBe('retired-teacher - Retired teacher on a tablet (820x1180 touch, network none, vision normal, tech low, reads-everything, patience 12)');
  });
});
