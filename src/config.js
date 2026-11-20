// Provider-neutral LLM configuration: any OpenAI-compatible endpoint, defaulting to local Ollama.
export const DEFAULTS = {
  baseUrl: 'http://localhost:11434/v1',
  model: 'llava',
  apiKey: 'ollama',
  maxSteps: 25,
};

export function loadConfig(env = process.env, overrides = {}) {
  const maxSteps = Number(overrides.maxSteps ?? env.USERTWIN_MAX_STEPS ?? DEFAULTS.maxSteps);
  if (!Number.isInteger(maxSteps) || maxSteps < 1) {
    throw new Error(`maxSteps must be a positive integer, got "${maxSteps}"`);
  }
  return {
    baseUrl: (overrides.baseUrl ?? env.USERTWIN_BASE_URL ?? DEFAULTS.baseUrl).replace(/\/+$/, ''),
    model: overrides.model ?? env.USERTWIN_MODEL ?? DEFAULTS.model,
    apiKey: overrides.apiKey ?? env.USERTWIN_API_KEY ?? DEFAULTS.apiKey,
    maxSteps,
  };
}
