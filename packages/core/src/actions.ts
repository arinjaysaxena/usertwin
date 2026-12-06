import { z } from 'zod';
import { AgentError } from './errors.js';
import type { ChatMessage, Llm } from './llm.js';

const thinkAloud = z.string().min(1, 'think_aloud must not be empty');
const mark = z.number().int().nonnegative();

/** The agent's action space. Every action carries a think-aloud string. */
export const actionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('click'), mark, think_aloud: thinkAloud }),
  z.object({ action: z.literal('type'), mark, text: z.string(), think_aloud: thinkAloud }),
  z.object({ action: z.literal('select'), mark, option: z.string().min(1), think_aloud: thinkAloud }),
  z.object({
    action: z.literal('scroll'),
    direction: z.enum(['up', 'down']),
    amount: z.number().int().positive().max(5000).default(400),
    think_aloud: thinkAloud,
  }),
  z.object({ action: z.literal('back'), think_aloud: thinkAloud }),
  z.object({ action: z.literal('wait'), think_aloud: thinkAloud }),
  z.object({ action: z.literal('done'), summary: z.string().min(1), think_aloud: thinkAloud }),
  z.object({ action: z.literal('give_up'), reason: z.string().min(1), think_aloud: thinkAloud }),
]);

export type Action = z.infer<typeof actionSchema>;
export type ActionType = Action['action'];
export const ACTION_TYPES: readonly ActionType[] = actionSchema.options.map((o) => o.shape.action.value);

/** Extract the first balanced JSON object from model text (tolerates prose and code fences around it). */
export function extractJsonObject(text: string): unknown {
  const start = text.indexOf('{');
  if (start < 0) throw new Error('no JSON object found in reply');
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
    } else if (ch === '"') inString = true;
    else if (ch === '{') depth++;
    else if (ch === '}' && --depth === 0) {
      return JSON.parse(text.slice(start, i + 1)) as unknown;
    }
  }
  throw new Error('unterminated JSON object in reply');
}

export type ParseResult = { ok: true; action: Action } | { ok: false; error: string };

export function parseAction(text: string): ParseResult {
  let json: unknown;
  try {
    json = extractJsonObject(text);
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
  const parsed = actionSchema.safeParse(json);
  if (parsed.success) return { ok: true, action: parsed.data };
  const detail = parsed.error.issues.map((i) => `${i.path.join('.') || 'action'}: ${i.message}`).join('; ');
  return { ok: false, error: detail };
}

export interface AskResult {
  action: Action;
  raw: string;
  /** True when the first reply was invalid and the retry produced the action. */
  retried: boolean;
}

/**
 * Ask the model for one action. Invalid output is retried exactly once with the validation
 * error fed back; a second failure raises AgentError so the session is recorded as an agent error.
 */
export async function askForAction(llm: Llm, messages: ChatMessage[]): Promise<AskResult> {
  const first = await llm.chat(messages);
  const a = parseAction(first);
  if (a.ok) return { action: a.action, raw: first, retried: false };

  const correction: ChatMessage[] = [
    ...messages,
    { role: 'assistant', content: first },
    { role: 'user', content: `That reply was rejected (${a.error}). Reply with ONE valid JSON object only.` },
  ];
  const second = await llm.chat(correction);
  const b = parseAction(second);
  if (b.ok) return { action: b.action, raw: second, retried: true };
  throw new AgentError(`Model output invalid after retry: ${b.error}`, second);
}
