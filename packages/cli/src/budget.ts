import { ConfigError, type ChatMessage, type Llm, type Persona } from '@usertwin/core';

/** Rough per-request sizes used for the pre-run estimate: prompt text, one screenshot, one JSON action. */
export const TOKENS_PER_STEP = { prompt: 1800, image: 1200, completion: 150 } as const;

/** Characters per token for English prose and JSON; good enough for budgeting, not for billing. */
const CHARS_PER_TOKEN = 4;

export interface Prices {
  /** Currency units per million input tokens; 0 for a local model. */
  inputPerMillion: number;
  outputPerMillion: number;
}

export interface Estimate {
  sessions: number;
  /** Upper bound on model calls: every session uses its full step budget. */
  maxSteps: number;
  inputTokens: number;
  outputTokens: number;
  /** Undefined when no prices are configured. */
  cost: number | undefined;
}

export function priceFromEnv(env: Readonly<Record<string, string | undefined>>): Prices {
  const read = (name: string): number => {
    const raw = env[name];
    if (raw === undefined || raw === '') return 0;
    const n = Number(raw);
    if (!Number.isFinite(n) || n < 0) throw new ConfigError(`${name} must be a non-negative number, got "${raw}"`);
    return n;
  };
  return { inputPerMillion: read('USERTWIN_PRICE_INPUT'), outputPerMillion: read('USERTWIN_PRICE_OUTPUT') };
}

function costOf(input: number, output: number, prices: Prices): number | undefined {
  if (prices.inputPerMillion === 0 && prices.outputPerMillion === 0) return undefined;
  return (input * prices.inputPerMillion + output * prices.outputPerMillion) / 1_000_000;
}

/** Worst-case estimate: each planned session runs to min(max-steps, persona patience). */
export function estimateRun(personas: readonly Persona[], sessionsPerPersona: readonly number[], maxSteps: number, prices: Prices): Estimate {
  let sessions = 0;
  let steps = 0;
  personas.forEach((persona, i) => {
    const n = sessionsPerPersona[i] ?? 0;
    sessions += n;
    steps += n * Math.min(maxSteps, persona.patience);
  });
  const inputTokens = steps * (TOKENS_PER_STEP.prompt + TOKENS_PER_STEP.image);
  const outputTokens = steps * TOKENS_PER_STEP.completion;
  return { sessions, maxSteps: steps, inputTokens, outputTokens, cost: costOf(inputTokens, outputTokens, prices) };
}

export function formatTokens(n: number): string {
  return n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 1000 ? `${String(Math.round(n / 1000))}k` : String(n);
}

export function formatEstimate(e: Estimate): string {
  const cost = e.cost === undefined ? 'no prices set, so cost is unknown (set USERTWIN_PRICE_INPUT / USERTWIN_PRICE_OUTPUT per million tokens)' : `up to ${e.cost.toFixed(2)}`;
  return `Estimate: ${String(e.sessions)} session(s), up to ${String(e.maxSteps)} model calls, ~${formatTokens(e.inputTokens)} input + ~${formatTokens(e.outputTokens)} output tokens; ${cost}`;
}

export function estimateMessageTokens(messages: readonly ChatMessage[]): number {
  let chars = 0;
  let images = 0;
  for (const m of messages) {
    if (typeof m.content === 'string') chars += m.content.length;
    else
      for (const part of m.content) {
        if (part.type === 'text') chars += part.text.length;
        else images += 1;
      }
  }
  return Math.ceil(chars / CHARS_PER_TOKEN) + images * TOKENS_PER_STEP.image;
}

export interface Meter {
  llm: Llm;
  usage(): { input: number; output: number; total: number; calls: number };
}

/** Wrap a model so every call is counted with the same estimate used before the run. */
export function meterLlm(inner: Llm): Meter {
  let input = 0;
  let output = 0;
  let calls = 0;
  return {
    llm: {
      async chat(messages, options) {
        calls += 1;
        input += estimateMessageTokens(messages);
        const reply = await inner.chat(messages, options);
        output += Math.ceil(reply.length / CHARS_PER_TOKEN);
        return reply;
      },
    },
    usage: () => ({ input, output, total: input + output, calls }),
  };
}
