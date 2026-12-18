import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { extractJsonObject } from './actions.js';
import { ConfigError } from './errors.js';
import type { Llm, ChatMessage } from './llm.js';
import { getPersona, personaSchema, PERSONAS, type Persona } from './personas.js';

/** Limits that keep an authored persona usable; the base schema only checks shape. */
const LIMITS = {
  patience: { min: 3, max: 40 },
  traits: { max: 8 },
  viewport: { min: 240, max: 3840 },
} as const;

const LANGUAGE = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;

const authoredSchema = personaSchema.superRefine((p, ctx) => {
  const issue = (path: (string | number)[], message: string): void => {
    ctx.addIssue({ code: 'custom', path, message });
  };
  if (p.patience < LIMITS.patience.min || p.patience > LIMITS.patience.max) {
    issue(['patience'], `patience must be between ${String(LIMITS.patience.min)} and ${String(LIMITS.patience.max)} steps`);
  }
  if (p.traits.length > LIMITS.traits.max) issue(['traits'], `at most ${String(LIMITS.traits.max)} traits`);
  if (new Set(p.traits.map((t) => t.toLowerCase())).size !== p.traits.length) issue(['traits'], 'traits must be distinct');
  const { width, height } = p.device.viewport;
  for (const [axis, value] of [['width', width], ['height', height]] as const) {
    if (value < LIMITS.viewport.min || value > LIMITS.viewport.max) {
      issue(['device', 'viewport', axis], `viewport ${axis} must be between ${String(LIMITS.viewport.min)} and ${String(LIMITS.viewport.max)}`);
    }
  }
  const zoom = p.preferences?.zoom ?? 1;
  if (zoom > 1 && width / zoom < LIMITS.viewport.min) {
    issue(['preferences', 'zoom'], `zoom ${String(zoom)} leaves a viewport narrower than ${String(LIMITS.viewport.min)} CSS pixels; lower the zoom or widen the viewport`);
  }
  if (p.preferences?.keyboardOnly === true && p.device.touch) {
    issue(['preferences', 'keyboardOnly'], 'a keyboard-only persona cannot have a touch device');
  }
  if (p.device.touch && width > 1100) issue(['device', 'touch'], 'a touch device cannot have a desktop-width viewport (wider than 1100px)');
  if (!LANGUAGE.test(p.language)) issue(['language'], 'language must be a language tag such as "en" or "pt-BR"');
});

export interface PersonaCheckOptions {
  /** Ids that are already taken (the built-ins are always taken). */
  reservedIds?: readonly string[];
}

function formatIssues(error: z.ZodError): string {
  return error.issues.map((i) => `${i.path.length > 0 ? i.path.join('.') : 'persona'}: ${i.message}`).join('; ');
}

function parseReply(text: string): unknown {
  try {
    return extractJsonObject(text);
  } catch (e) {
    throw new ConfigError(`reply was not a JSON object: ${e instanceof Error ? e.message : String(e)}`);
  }
}

/** Validate untrusted persona data (model output or a file). Throws ConfigError listing every problem. */
export function validatePersona(data: unknown, options: PersonaCheckOptions = {}): Persona {
  const parsed = authoredSchema.safeParse(data);
  if (!parsed.success) throw new ConfigError(formatIssues(parsed.error));
  const persona = parsed.data;
  const taken = new Set([...Object.keys(PERSONAS), ...(options.reservedIds ?? [])]);
  if (taken.has(persona.id)) throw new ConfigError(`id: "${persona.id}" is already taken; choose another id`);
  return persona;
}

/**
 * Read custom personas from a JSON file holding one persona or an array of them.
 * Synchronous so that argument parsing can stay synchronous.
 */
export function loadPersonaFile(path: string): Persona[] {
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch (e) {
    throw new ConfigError(`Cannot read persona file ${path}: ${e instanceof Error ? e.message : String(e)}`);
  }
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (e) {
    throw new ConfigError(`Persona file ${path} is not valid JSON: ${e instanceof Error ? e.message : String(e)}`);
  }
  const entries: unknown[] = Array.isArray(data) ? data : [data];
  if (entries.length === 0) throw new ConfigError(`Persona file ${path} is empty`);
  const out: Persona[] = [];
  for (const [i, entry] of entries.entries()) {
    try {
      out.push(validatePersona(entry, { reservedIds: out.map((p) => p.id) }));
    } catch (e) {
      const where = Array.isArray(data) ? ` (entry ${String(i + 1)})` : '';
      throw new ConfigError(`Persona file ${path}${where}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return out;
}

const SCHEMA_HELP = `Reply with ONE JSON object and nothing else, using exactly these fields:
{
  "id": lowercase letters, digits and dashes,
  "name": short title,
  "description": 1-3 sentences on who they are and how they use the web,
  "patience": integer, how many steps before they give up (${String(LIMITS.patience.min)}-${String(LIMITS.patience.max)}; impatient people 5-8, patient ones 10-15),
  "traits": 3-${String(LIMITS.traits.max)} distinct strings, each one concrete behaviour that shapes how they use a page,
  "device": {"viewport": {"width": px, "height": px}, "touch": true|false},
  "network": "none" | "slow-3g",
  "vision": "normal" | "low",
  "techLiteracy": "low" | "medium" | "high",
  "readingStyle": "skims" | "reads-everything",
  "language": language tag such as "en",
  "preferences": optional {"colorScheme": "light"|"dark", "reducedMotion": true|false, "highContrast": true|false, "zoom": 1-5 (2 means the browser is zoomed to 200%), "keyboardOnly": true|false (no mouse or touch; Tab and Enter only)}
}
Phones are about 390x844 with touch true; desktops about 1280x800 with touch false.
Use "vision": "low" only when the description implies low vision, and "slow-3g" only when it implies a poor connection.
Add "preferences" only for settings the description implies (dark mode, motion sensitivity, high contrast, zoomed-in text, keyboard-only use); leave it out otherwise.
Describe behaviour, not a stereotype: no medical claims, no names of real people.`;

export interface AuthorOptions {
  /** Force this id instead of the one the model chose. */
  id?: string;
  /** Model attempts, each one told what was wrong with the last. */
  maxAttempts?: number;
  reservedIds?: readonly string[];
}

/** Turn a short free-text description into a validated persona with the help of a model. */
export async function authorPersona(llm: Llm, description: string, options: AuthorOptions = {}): Promise<Persona> {
  const text = description.trim();
  if (text.length < 10) throw new ConfigError('Describe the persona in at least a few words, e.g. "a retired teacher on a tablet who dislikes small print".');
  if (text.length > 600) throw new ConfigError('Keep the persona description under 600 characters.');
  const maxAttempts = options.maxAttempts ?? 3;
  const example = getPersona('skimmer');
  const messages: ChatMessage[] = [
    { role: 'system', content: `You design personas for synthetic usability testing.\n${SCHEMA_HELP}\nExample:\n${JSON.stringify(example)}` },
    { role: 'user', content: `Persona to create: ${text}${options.id ? `\nUse the id "${options.id}".` : ''}` },
  ];
  let problem = '';
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const reply = await llm.chat(messages, { temperature: 0.3 });
    try {
      const raw = parseReply(reply);
      const candidate = options.id && typeof raw === 'object' && raw !== null ? { ...raw, id: options.id } : raw;
      return validatePersona(candidate, options.reservedIds ? { reservedIds: options.reservedIds } : {});
    } catch (e) {
      if (!(e instanceof ConfigError)) throw e;
      problem = e.message;
      messages.push({ role: 'assistant', content: reply }, { role: 'user', content: `That persona was rejected: ${problem}. Reply again with the corrected JSON object only.` });
    }
  }
  throw new ConfigError(`The model could not produce a valid persona after ${String(maxAttempts)} attempts. Last problem: ${problem}`);
}

/** A readable summary line for `persona check` and `persona new`. */
export function describePersona(p: Persona): string {
  const device = `${String(p.device.viewport.width)}x${String(p.device.viewport.height)}${p.device.touch ? ' touch' : ''}`;
  const { colorScheme, reducedMotion, highContrast, zoom, keyboardOnly } = p.preferences ?? {};
  const settings = [
    ...(colorScheme ? [`${colorScheme} mode`] : []),
    ...(reducedMotion ? ['reduced motion'] : []),
    ...(highContrast ? ['high contrast'] : []),
    ...(zoom !== undefined && zoom > 1 ? [`${String(Math.round(zoom * 100))}% zoom`] : []),
    ...(keyboardOnly ? ['keyboard only'] : []),
  ];
  const prefs = settings.length > 0 ? `, ${settings.join(', ')}` : '';
  return `${p.id} - ${p.name} (${device}, network ${p.network}, vision ${p.vision}, tech ${p.techLiteracy}, ${p.readingStyle}, patience ${String(p.patience)}${prefs})`;
}
