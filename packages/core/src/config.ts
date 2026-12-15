import { z } from 'zod';
import { ConfigError } from './errors.js';

/** Provider-neutral model configuration: any OpenAI-compatible endpoint, defaulting to local Ollama. */
export const DEFAULTS = {
  baseUrl: 'http://localhost:11434/v1',
  model: 'llava',
  apiKey: 'ollama',
  maxSteps: 25,
  maxSessions: 30,
  llmRetries: 3,
  llmTimeoutMs: 120_000,
} as const;

const configSchema = z.object({
  baseUrl: z.string().url(),
  model: z.string().min(1),
  apiKey: z.string(),
  maxSteps: z.number().int().min(1),
  maxSessions: z.number().int().min(1),
  /** Extra attempts after a transient model failure (network error, timeout, 408/425/429/5xx). */
  llmRetries: z.number().int().min(0).max(10),
  /** Longest a single model request may take before it is abandoned. */
  llmTimeoutMs: z.number().int().min(1),
});

export type Config = z.infer<typeof configSchema>;
export type ConfigOverrides = Partial<{
  baseUrl: string;
  model: string;
  apiKey: string;
  maxSteps: number | string;
  maxSessions: number | string;
  llmRetries: number | string;
  llmTimeoutMs: number | string;
}>;
export type Env = Readonly<Record<string, string | undefined>>;

function hintFor(field: string, message: string | undefined): string {
  if (field === 'maxSteps' || field === 'maxSessions' || field === 'llmTimeoutMs') return 'must be a positive integer';
  if (field === 'llmRetries') return 'must be an integer from 0 to 10';
  return message ?? 'invalid';
}

/** Resolve configuration: explicit overrides win over USERTWIN_* env vars, which win over defaults. */
export function loadConfig(env: Env = process.env, overrides: ConfigOverrides = {}): Config {
  const candidate = {
    baseUrl: (overrides.baseUrl ?? env.USERTWIN_BASE_URL ?? DEFAULTS.baseUrl).replace(/\/+$/, ''),
    model: overrides.model ?? env.USERTWIN_MODEL ?? DEFAULTS.model,
    apiKey: overrides.apiKey ?? env.USERTWIN_API_KEY ?? DEFAULTS.apiKey,
    maxSteps: Number(overrides.maxSteps ?? env.USERTWIN_MAX_STEPS ?? DEFAULTS.maxSteps),
    maxSessions: Number(overrides.maxSessions ?? env.USERTWIN_MAX_SESSIONS ?? DEFAULTS.maxSessions),
    llmRetries: Number(overrides.llmRetries ?? env.USERTWIN_LLM_RETRIES ?? DEFAULTS.llmRetries),
    llmTimeoutMs: Number(overrides.llmTimeoutMs ?? env.USERTWIN_LLM_TIMEOUT_MS ?? DEFAULTS.llmTimeoutMs),
  };
  const parsed = configSchema.safeParse(candidate);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const field = issue?.path.join('.') ?? 'config';
    const hint = hintFor(field, issue?.message);
    throw new ConfigError(`${field} ${hint}, got "${String((candidate as Record<string, unknown>)[field])}"`);
  }
  return parsed.data;
}
