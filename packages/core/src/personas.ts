import { z } from 'zod';
import { ConfigError } from './errors.js';

const viewport = z.object({ width: z.number().int().positive(), height: z.number().int().positive() });

/** What the person's device or system settings ask a page to do; unset means the browser default. */
export const preferencesSchema = z
  .object({
    /** `prefers-color-scheme`. */
    colorScheme: z.enum(['light', 'dark']).optional(),
    /** `prefers-reduced-motion: reduce`. */
    reducedMotion: z.boolean().optional(),
    /** Forced colors (Windows high contrast): `forced-colors: active`. */
    highContrast: z.boolean().optional(),
    /** Browser zoom as a factor: `2` is 200 %, so the page lays out in half as many CSS pixels. */
    zoom: z.number().min(1).max(5).optional(),
    /** Uses no pointer: controls are reached with Tab and activated with Enter or Space. */
    keyboardOnly: z.boolean().optional(),
  })
  .strict();

export type PersonaPreferences = z.infer<typeof preferencesSchema>;

export const personaSchema = z.object({
  id: z.string().regex(/^[a-z0-9][a-z0-9-]*$/, 'id must be lowercase letters, digits and dashes'),
  name: z.string().min(1),
  description: z.string().min(1),
  /** Step budget before the persona gives up. */
  patience: z.number().int().positive(),
  traits: z.array(z.string().min(1)).min(3),
  device: z.object({ viewport, touch: z.boolean() }),
  /** `slow-3g` is applied through CDP network emulation. */
  network: z.enum(['none', 'slow-3g']),
  /** `low` renders screenshots blurred and with reduced contrast. */
  vision: z.enum(['normal', 'low']),
  techLiteracy: z.enum(['low', 'medium', 'high']),
  readingStyle: z.enum(['skims', 'reads-everything']),
  language: z.string().min(2),
  /** System settings the persona has turned on; the page sees them as media features. */
  preferences: preferencesSchema.optional(),
});

export type Persona = z.infer<typeof personaSchema>;

const DESKTOP = { viewport: { width: 1280, height: 800 }, touch: false } as const;
const PHONE = { viewport: { width: 390, height: 844 }, touch: true } as const;

const BUILT_IN: readonly Persona[] = [
  {
    id: 'novice',
    name: 'Nervous first-timer',
    description:
      'Rarely uses the web beyond email and shopping. Reads labels literally, avoids anything that sounds irreversible, and is unsure what icons mean.',
    patience: 6,
    traits: [
      'takes labels at face value and ignores jargon',
      'hesitates before buttons that sound destructive or financial',
      'does not know common icon conventions (hamburger, kebab, gear)',
      'gives up after a handful of fruitless attempts',
    ],
    device: DESKTOP,
    network: 'none',
    vision: 'normal',
    techLiteracy: 'low',
    readingStyle: 'reads-everything',
    language: 'en',
  },
  {
    id: 'skimmer',
    name: 'Impatient skimmer',
    description:
      'Tech-comfortable but in a hurry. Scans for big buttons and headings, skips body text, and clicks the first thing that looks plausible.',
    patience: 8,
    traits: [
      'does not read paragraphs, only headings and button text',
      'clicks the most visually prominent element first',
      'abandons a flow if a form asks for more than is obviously needed',
      'notices slow or unresponsive pages immediately',
    ],
    device: DESKTOP,
    network: 'none',
    vision: 'normal',
    techLiteracy: 'high',
    readingStyle: 'skims',
    language: 'en',
  },
  {
    id: 'low-vision',
    name: 'Low-vision keyboard user',
    description:
      'Uses large text and relies on clear contrast, visible focus and descriptive link text. Small or low-contrast targets are easy to miss.',
    patience: 10,
    traits: [
      'struggles with small, low-contrast or icon-only controls',
      'depends on descriptive link and button text',
      'is confused by content that moves or appears without warning',
      'prefers fewer, larger, clearly labelled targets',
    ],
    device: DESKTOP,
    network: 'none',
    vision: 'low',
    techLiteracy: 'medium',
    readingStyle: 'reads-everything',
    language: 'en',
  },
  {
    id: 'mobile-impatient',
    name: 'Impatient phone user',
    description:
      'Browses one-handed on a phone over a patchy connection. Expects everything important near the top of the screen and leaves quickly when pages are slow.',
    patience: 7,
    traits: [
      'rarely scrolls far past the first screen',
      'taps the most prominent control first',
      'is frustrated by tiny tap targets and long forms',
      'abandons pages that are slow to respond',
    ],
    device: PHONE,
    network: 'slow-3g',
    vision: 'normal',
    techLiteracy: 'medium',
    readingStyle: 'skims',
    language: 'en',
  },
];

export const PERSONAS: Readonly<Record<string, Persona>> = Object.fromEntries(BUILT_IN.map((p) => [p.id, p]));

export function listPersonas(): Persona[] {
  return [...BUILT_IN];
}

export function getPersona(id: string): Persona {
  const persona = PERSONAS[id];
  if (!persona) {
    throw new ConfigError(`Unknown persona "${id}". Available: ${Object.keys(PERSONAS).join(', ')}`);
  }
  return persona;
}

/** Parse a comma-separated persona list such as `novice,low-vision`; `custom` personas are looked up first. */
export function parsePersonaList(list: string, custom: readonly Persona[] = []): Persona[] {
  const ids = list
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (ids.length === 0) throw new ConfigError('Provide at least one persona id');
  const byId = new Map(custom.map((p) => [p.id, p]));
  return [...new Set(ids)].map((id) => {
    const found = byId.get(id);
    if (found) return found;
    if (PERSONAS[id]) return getPersona(id);
    throw new ConfigError(`Unknown persona "${id}". Available: ${[...Object.keys(PERSONAS), ...byId.keys()].join(', ')}`);
  });
}
