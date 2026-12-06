import { LlmError } from './errors.js';
import type { Config } from './config.js';

export type ContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } };

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string | ContentPart[];
}

export interface ChatOptions {
  temperature?: number;
  signal?: AbortSignal;
}

export interface Llm {
  chat(messages: ChatMessage[], options?: ChatOptions): Promise<string>;
}

type FetchLike = (url: string, init: RequestInit) => Promise<Pick<Response, 'ok' | 'status' | 'json' | 'text'>>;

export function imagePart(pngBase64: string): ContentPart {
  return { type: 'image_url', image_url: { url: `data:image/png;base64,${pngBase64}` } };
}

interface CompletionBody {
  choices?: { message?: { content?: unknown } }[];
}

/** Minimal OpenAI-compatible chat-completions client. `fetchImpl` is injectable so tests never touch the network. */
export function createLlm(config: Pick<Config, 'baseUrl' | 'model' | 'apiKey'>, fetchImpl: FetchLike = fetch): Llm {
  return {
    async chat(messages, { temperature = 0.4, signal } = {}) {
      const init: RequestInit = {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${config.apiKey}` },
        body: JSON.stringify({ model: config.model, messages, temperature }),
        ...(signal ? { signal } : {}),
      };
      let res;
      try {
        res = await fetchImpl(`${config.baseUrl}/chat/completions`, init);
      } catch (e) {
        throw new LlmError(`LLM request could not be sent: ${e instanceof Error ? e.message : String(e)}`);
      }
      if (!res.ok) {
        const body = await res.text().catch(() => '');
        throw new LlmError(`LLM request failed (${String(res.status)}): ${body.slice(0, 200)}`, res.status);
      }
      const data = (await res.json()) as CompletionBody;
      const text = data.choices?.[0]?.message?.content;
      if (typeof text !== 'string') throw new LlmError('LLM response had no message content');
      return text;
    },
  };
}
