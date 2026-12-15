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

type FetchResponse = Pick<Response, 'ok' | 'status' | 'json' | 'text'> & { headers?: Pick<Headers, 'get'> };
type FetchLike = (url: string, init: RequestInit) => Promise<FetchResponse>;

/** Statuses worth another attempt: request timeout, too early, rate limit and server-side errors. */
const RETRYABLE_STATUS = new Set([408, 425, 429, 500, 502, 503, 504]);
const BASE_DELAY_MS = 500;
const MAX_BACKOFF_MS = 8000;
/** A server asking for a longer pause than this is treated as down rather than waited for. */
const MAX_RETRY_AFTER_MS = 30_000;

export interface LlmClientOptions {
  /** Waits between attempts; injectable so tests do not sleep. Rejects when `signal` aborts. */
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  /** Jitter source in [0, 1); injectable for deterministic tests. */
  random?: () => number;
}

export function imagePart(pngBase64: string): ContentPart {
  return { type: 'image_url', image_url: { url: `data:image/png;base64,${pngBase64}` } };
}

interface CompletionBody {
  choices?: { message?: { content?: unknown } }[];
}

function abortReason(signal: AbortSignal | undefined): Error {
  return signal?.reason instanceof Error ? signal.reason : new Error('aborted');
}

function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortReason(signal));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(abortReason(signal));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/** Milliseconds a `Retry-After` header asks for (delta-seconds or an HTTP date), if it is usable. */
export function parseRetryAfter(value: string | null | undefined, now: number = Date.now()): number | undefined {
  if (value === null || value === undefined) return undefined;
  const text = value.trim();
  if (/^\d+(\.\d+)?$/.test(text)) return Math.round(Number(text) * 1000);
  const date = Date.parse(text);
  return Number.isNaN(date) ? undefined : Math.max(0, date - now);
}

/** Pause before retry number `attempt` (0-based): the server's `Retry-After`, else capped exponential backoff with jitter. */
export function retryDelayMs(attempt: number, retryAfterMs: number | undefined, random: () => number): number {
  if (retryAfterMs !== undefined) return Math.min(retryAfterMs, MAX_RETRY_AFTER_MS);
  const backoff = Math.min(BASE_DELAY_MS * 2 ** attempt, MAX_BACKOFF_MS);
  return Math.round(backoff * (0.5 + random() / 2));
}

/**
 * Minimal OpenAI-compatible chat-completions client. `fetchImpl` is injectable so tests never touch the network.
 *
 * Each request is abandoned after `llmTimeoutMs`. Network errors, timeouts and the statuses in
 * {@link RETRYABLE_STATUS} are retried up to `llmRetries` more times, so one rate-limit response or a
 * dropped connection does not end a session; other 4xx responses and malformed replies fail at once.
 */
export function createLlm(
  config: Pick<Config, 'baseUrl' | 'model' | 'apiKey'> & Partial<Pick<Config, 'llmRetries' | 'llmTimeoutMs'>>,
  fetchImpl: FetchLike = fetch,
  { sleep = defaultSleep, random = Math.random }: LlmClientOptions = {},
): Llm {
  const retries = config.llmRetries ?? 3;
  const timeoutMs = config.llmTimeoutMs ?? 120_000;
  return {
    async chat(messages, { temperature = 0.4, signal } = {}) {
      const body = JSON.stringify({ model: config.model, messages, temperature });
      for (let attempt = 0; ; attempt++) {
        const timeout = AbortSignal.timeout(timeoutMs);
        const init: RequestInit = {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${config.apiKey}` },
          body,
          signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        };
        let res: FetchResponse;
        try {
          res = await fetchImpl(`${config.baseUrl}/chat/completions`, init);
        } catch (e) {
          const reason = timeout.aborted && !signal?.aborted ? `timed out after ${String(timeoutMs)} ms` : e instanceof Error ? e.message : String(e);
          if (signal?.aborted || attempt >= retries) throw new LlmError(`LLM request could not be sent: ${reason}`);
          await pause(sleep, retryDelayMs(attempt, undefined, random), signal);
          continue;
        }
        if (!res.ok) {
          const text = await res.text().catch(() => '');
          if (RETRYABLE_STATUS.has(res.status) && attempt < retries) {
            await pause(sleep, retryDelayMs(attempt, parseRetryAfter(res.headers?.get('retry-after')), random), signal);
            continue;
          }
          throw new LlmError(`LLM request failed (${String(res.status)}): ${text.slice(0, 200)}`, res.status);
        }
        const data = (await res.json()) as CompletionBody;
        const content = data.choices?.[0]?.message?.content;
        if (typeof content !== 'string') throw new LlmError('LLM response had no message content');
        return content;
      }
    },
  };
}

async function pause(sleep: NonNullable<LlmClientOptions['sleep']>, ms: number, signal: AbortSignal | undefined): Promise<void> {
  try {
    await sleep(ms, signal);
  } catch {
    throw new LlmError('LLM request was aborted while waiting to retry');
  }
}
