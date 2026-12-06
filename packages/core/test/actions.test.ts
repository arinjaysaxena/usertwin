import { describe, expect, it } from 'vitest';
import { AgentError, ACTION_TYPES, askForAction, extractJsonObject, parseAction, type Llm } from '../src/index.js';

const click = '{"action":"click","mark":3,"think_aloud":"That looks like the sign up button"}';

function scripted(replies: string[]): Llm & { calls: number } {
  const state = { calls: 0 };
  return {
    get calls() {
      return state.calls;
    },
    chat() {
      const r = replies[state.calls++];
      return r === undefined ? Promise.reject(new Error('no more replies')) : Promise.resolve(r);
    },
  };
}

describe('parseAction', () => {
  it('exposes the full action space', () => {
    expect([...ACTION_TYPES].sort()).toEqual(['back', 'click', 'done', 'give_up', 'scroll', 'select', 'type', 'wait']);
  });

  it('parses each action kind and applies the scroll default', () => {
    const r = parseAction('{"action":"scroll","direction":"down","think_aloud":"looking for more"}');
    expect(r).toEqual({ ok: true, action: { action: 'scroll', direction: 'down', amount: 400, think_aloud: 'looking for more' } });
    expect(parseAction('{"action":"type","mark":1,"text":"a@b.c","think_aloud":"email"}').ok).toBe(true);
    expect(parseAction('{"action":"give_up","reason":"lost","think_aloud":"I give up"}').ok).toBe(true);
  });

  it('requires think_aloud on every action', () => {
    const r = parseAction('{"action":"click","mark":1}');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(/think_aloud/);
  });

  it('rejects unknown actions and negative marks', () => {
    expect(parseAction('{"action":"hover","mark":1,"think_aloud":"x"}').ok).toBe(false);
    expect(parseAction('{"action":"click","mark":-1,"think_aloud":"x"}').ok).toBe(false);
  });

  it('tolerates prose and code fences around the JSON', () => {
    expect(parseAction('Sure!\n```json\n' + click + '\n```').ok).toBe(true);
  });
});

describe('extractJsonObject', () => {
  it('handles braces inside strings and nested objects', () => {
    expect(extractJsonObject('x {"a":"}{","b":{"c":1}} y')).toEqual({ a: '}{', b: { c: 1 } });
  });
  it('reports missing or unterminated objects', () => {
    expect(() => extractJsonObject('no json')).toThrow(/no JSON/);
    expect(() => extractJsonObject('{"a":1')).toThrow(/unterminated/);
  });
});

describe('askForAction', () => {
  const msgs = [{ role: 'user' as const, content: 'go' }];

  it('returns a valid first reply without retrying', async () => {
    const llm = scripted([click]);
    const r = await askForAction(llm, msgs);
    expect(r.retried).toBe(false);
    expect(llm.calls).toBe(1);
  });

  it('retries once with the validation error and succeeds', async () => {
    const seen: string[] = [];
    const llm: Llm = {
      chat(m) {
        seen.push(JSON.stringify(m));
        return Promise.resolve(seen.length === 1 ? 'I will click it' : click);
      },
    };
    const r = await askForAction(llm, msgs);
    expect(r.retried).toBe(true);
    expect(seen[1]).toMatch(/rejected/);
  });

  it('raises AgentError after a second invalid reply, never skipping silently', async () => {
    const llm = scripted(['nope', '{"action":"click"}']);
    await expect(askForAction(llm, msgs)).rejects.toBeInstanceOf(AgentError);
    expect(llm.calls).toBe(2);
  });
});
