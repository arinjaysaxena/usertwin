import type { Action } from '../actions.js';
import type { ChatMessage, ChatOptions, Llm } from '../llm.js';

/** A scripted step is a finished action, or raw text for exercising the invalid-output path. */
export type ScriptStep = Action | { raw: string };

export class ScriptExhaustedError extends Error {
  override readonly name = 'ScriptExhaustedError';
}

/**
 * Deterministic stand-in for a model: replies with the next scripted step each time it is asked.
 * Tests use it to drive the agent with no network and no API key. Every request is recorded.
 */
export class ScriptedModel implements Llm {
  readonly requests: ChatMessage[][] = [];
  private index = 0;

  constructor(private readonly steps: readonly ScriptStep[]) {}

  get remaining(): number {
    return this.steps.length - this.index;
  }

  chat(messages: ChatMessage[], _options?: ChatOptions): Promise<string> {
    this.requests.push(messages);
    const step = this.steps[this.index++];
    if (step === undefined) return Promise.reject(new ScriptExhaustedError(`scripted model asked for step ${String(this.index)} of ${String(this.steps.length)}`));
    return Promise.resolve('raw' in step ? step.raw : JSON.stringify(step));
  }
}
