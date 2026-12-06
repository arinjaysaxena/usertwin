import { z } from 'zod';
import { ConfigError } from './errors.js';

/** Provider-neutral model configuration: any OpenAI-compatible endpoint, defaulting to local Ollama. */
export const DEFAULTS = {
  baseUrl: 'http://localhost:11434/v1',
  model: 'llava',
  apiKey: 'ollama',
  maxSteps: 25,
  maxSessions: 30,
} as const;

const configSchema = z.object({
  baseUrl: z.string().url(),
  model: z.string().min(1),
  apiKey: z.string(),
  maxSteps: z.number().int().min(1),
  maxSessions: z.number().int().min(1),
});

export type Config = z.infer<typeof configSchema>;
export type ConfigOverrides = Partial<{
  baseUrl: string;
  model: string;
  apiKey: string;
  maxSteps: number | string;
  maxSessions: number | string;
}>;
export type Env = Readonly<Record<string, string | undefined>>;

/** Resolve configuration: explicit overrides win over USERTWIN_* env vars, which win over defaults. */
export function loadConfig(env: Env = process.env, overrides: ConfigOverrides = {}): Config {
  const candidate = {
    baseUrl: (overrides.baseUrl ?? env.USERTWIN_BASE_URL ?? DEFAULTS.baseUrl).replace(/\/+$/, ''),
    model: overrides.model ?? env.USERTWIN_MODEL ?? DEFAULTS.model,
    apiKey: overrides.apiKey ?? env.USERTWIN_API_KEY ?? DEFAULTS.apiKey,
    maxSteps: Number(overrides.maxSteps ?? env.USERTWIN_MAX_STEPS ?? DEFAULTS.maxSteps),
    maxSessions: Number(overrides.maxSessions ?? env.USERTWIN_MAX_SESSIONS ?? DEFAULTS.maxSessions),
  };
  const parsed = configSchema.safeParse(candidate);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const field = issue?.path.join('.') ?? 'config';
    const hint = field === 'maxSteps' || field === 'maxSessions' ? 'must be a positive integer' : (issue?.message ?? 'invalid');
    throw new ConfigError(`${field} ${hint}, got "${String((candidate as Record<string, unknown>)[field])}"`);
  }
  return parsed.data;
}
