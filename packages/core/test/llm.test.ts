import { describe, expect, it } from 'vitest';
import { LlmError, createLlm, imagePart, loadConfig, parseRetryAfter, retryDelayMs } from '../src/index.js';

const cfg = { baseUrl: 'http://llm/v1', model: 'm', apiKey: 'k' };
const ok = (content: unknown) => ({
  ok: true,
  status: 200,
  json: () => Promise.resolve({ choices: [{ message: { content } }] }),
  text: () => Promise.resolve(''),
});

describe('createLlm', () => {
  it('posts an OpenAI-compatible request and returns the text', async () => {
    let seen: { url: string; init: RequestInit } | undefined;
    const llm = createLlm(cfg, (url, init) => {
      seen = { url, init };
      return Promise.resolve(ok('hello'));
    });
    const out = await llm.chat([{ role: 'user', content: [imagePart('AAA')] }]);
    expect(out).toBe('hello');
    expect(seen?.url).toBe('http://llm/v1/chat/completions');
    expect((seen?.init.headers as Record<string, string>).authorization).toBe('Bearer k');
    const body = JSON.parse(seen?.init.body as string) as { model: string; messages: { content: { image_url: { url: string } }[] }[] };
    expect(body.model).toBe('m');
    expect(body.messages[0]?.content[0]?.image_url.url).toBe('data:image/png;base64,AAA');
  });

  it('surfaces HTTP errors with status and body', async () => {
    const llm = createLlm({ ...cfg, llmRetries: 0 }, () =>
      Promise.resolve({ ok: false, status: 500, json: () => Promise.resolve({}), text: () => Promise.resolve('boom') }),
    );
    const err = await llm.chat([]).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(LlmError);
    expect((err as LlmError).status).toBe(500);
    expect((err as LlmError).message).toMatch(/500.*boom/);
  });

  it('wraps transport failures', async () => {
    const llm = createLlm({ ...cfg, llmRetries: 0 }, () => Promise.reject(new Error('ECONNREFUSED')));
    await expect(llm.chat([])).rejects.toThrow(/could not be sent: ECONNREFUSED/);
  });

  it('rejects responses without text content', async () => {
    const llm = createLlm(cfg, () => Promise.resolve({ ...ok(null), json: () => Promise.resolve({ choices: [] }) }));
    await expect(llm.chat([])).rejects.toThrow(/no message content/);
  });
});

const fail = (status: number, headers: Record<string, string> = {}, body = 'busy') => ({
  ok: false,
  status,
  headers: { get: (name: string) => headers[name.toLowerCase()] ?? null },
  json: () => Promise.resolve({}),
  text: () => Promise.resolve(body),
});

/** A client whose waits are recorded instead of slept, and whose responses are scripted in order. */
function scripted(replies: (() => ReturnType<typeof fail> | ReturnType<typeof ok> | Promise<never>)[], config: object = {}) {
  const waits: number[] = [];
  const calls: RequestInit[] = [];
  const llm = createLlm(
    { ...cfg, ...config },
    (_url, init) => {
      calls.push(init);
      const next = replies[calls.length - 1];
      if (!next) throw new Error('more requests than scripted');
      return Promise.resolve().then(next);
    },
    {
      sleep: (ms) => {
        waits.push(ms);
        return Promise.resolve();
      },
      random: () => 1,
    },
  );
  return { llm, waits, calls };
}

describe('createLlm retries', () => {
  it.each([408, 425, 429, 500, 502, 503, 504])('retries status %i and returns the later success', async (status) => {
    const { llm, calls } = scripted([() => fail(status), () => ok('fine')]);
    expect(await llm.chat([])).toBe('fine');
    expect(calls).toHaveLength(2);
  });

  it('retries a dropped connection', async () => {
    const { llm, calls } = scripted([() => Promise.reject(new Error('ECONNRESET')), () => ok('back')]);
    expect(await llm.chat([])).toBe('back');
    expect(calls).toHaveLength(2);
  });

  it.each([400, 401, 403, 404, 422])('does not retry status %i', async (status) => {
    const { llm, calls } = scripted([() => fail(status), () => ok('never')]);
    await expect(llm.chat([])).rejects.toMatchObject({ status });
    expect(calls).toHaveLength(1);
  });

  it('does not retry a reply without message content', async () => {
    const { llm, calls } = scripted([() => ({ ...ok(null), json: () => Promise.resolve({ choices: [] }) }), () => ok('never')]);
    await expect(llm.chat([])).rejects.toThrow(/no message content/);
    expect(calls).toHaveLength(1);
  });

  it('gives up after llmRetries extra attempts and reports the last failure', async () => {
    const { llm, calls } = scripted([() => fail(503, {}, 'a'), () => fail(503, {}, 'b'), () => fail(429, {}, 'c')], { llmRetries: 2 });
    const err = await llm.chat([]).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(LlmError);
    expect((err as LlmError).status).toBe(429);
    expect((err as LlmError).message).toMatch(/429.*c/);
    expect(calls).toHaveLength(3);
  });

  it('makes a single attempt when llmRetries is 0', async () => {
    const { llm, calls } = scripted([() => fail(503)], { llmRetries: 0 });
    await expect(llm.chat([])).rejects.toThrow(/503/);
    expect(calls).toHaveLength(1);
  });

  it('backs off exponentially (jitter at its maximum here) up to a cap', async () => {
    const { llm, waits } = scripted(
      [() => fail(500), () => fail(500), () => fail(500), () => fail(500), () => fail(500), () => ok('x')],
      { llmRetries: 5 },
    );
    await llm.chat([]);
    expect(waits).toEqual([500, 1000, 2000, 4000, 8000]);
  });

  it('waits for Retry-After instead of backing off, capped at 30 s', async () => {
    const { llm, waits } = scripted([() => fail(429, { 'retry-after': '2' }), () => fail(429, { 'retry-after': '600' }), () => ok('x')]);
    await llm.chat([]);
    expect(waits).toEqual([2000, 30_000]);
  });

  it('sends the same body on every attempt', async () => {
    const { llm, calls } = scripted([() => fail(500), () => ok('x')]);
    await llm.chat([{ role: 'user', content: 'hi' }], { temperature: 0.1 });
    expect(calls[1]?.body).toBe(calls[0]?.body);
    expect(JSON.parse(calls[0]?.body as string)).toMatchObject({ temperature: 0.1 });
  });

  it('does not retry once the caller has aborted', async () => {
    const controller = new AbortController();
    const { llm, calls } = scripted([
      () => {
        controller.abort();
        return Promise.reject(new Error('aborted'));
      },
      () => ok('never'),
    ]);
    await expect(llm.chat([], { signal: controller.signal })).rejects.toThrow(/could not be sent: aborted/);
    expect(calls).toHaveLength(1);
  });

  it('stops waiting to retry when the caller aborts during the pause', async () => {
    const controller = new AbortController();
    const llm = createLlm(cfg, () => Promise.resolve(fail(503)), {
      sleep: () => {
        controller.abort();
        return Promise.reject(new Error('aborted'));
      },
    });
    await expect(llm.chat([], { signal: controller.signal })).rejects.toThrow(/aborted while waiting to retry/);
  });

  it('abandons a request that exceeds llmTimeoutMs and reports the timeout', async () => {
    const llm = createLlm(
      { ...cfg, llmRetries: 0, llmTimeoutMs: 20 },
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init.signal?.addEventListener('abort', () => {
            reject(new Error('The operation was aborted'));
          });
        }),
    );
    await expect(llm.chat([])).rejects.toThrow(/timed out after 20 ms/);
  });

  it('passes a timeout signal to every attempt', async () => {
    const { llm, calls } = scripted([() => fail(500), () => ok('x')]);
    await llm.chat([]);
    expect(calls.every((c) => c.signal instanceof AbortSignal)).toBe(true);
    expect(calls[0]?.signal).not.toBe(calls[1]?.signal);
  });
});

describe('retry timing helpers', () => {
  it('reads Retry-After as seconds or an HTTP date and ignores nonsense', () => {
    expect(parseRetryAfter('3')).toBe(3000);
    expect(parseRetryAfter('1.5')).toBe(1500);
    const now = Date.parse('2026-01-01T00:00:00Z');
    expect(parseRetryAfter('Thu, 01 Jan 2026 00:00:07 GMT', now)).toBe(7000);
    expect(parseRetryAfter('Wed, 31 Dec 2025 23:00:00 GMT', now)).toBe(0);
    expect(parseRetryAfter('soon')).toBeUndefined();
    expect(parseRetryAfter(null)).toBeUndefined();
  });

  it('jitters between half and all of the backoff', () => {
    expect(retryDelayMs(1, undefined, () => 0)).toBe(500);
    expect(retryDelayMs(1, undefined, () => 0.999)).toBe(1000);
    expect(retryDelayMs(20, undefined, () => 1)).toBe(8000);
  });
});

describe('loadConfig for the model client', () => {
  it('defaults to 3 retries and a 120 s timeout and reads the env vars', () => {
    expect(loadConfig({})).toMatchObject({ llmRetries: 3, llmTimeoutMs: 120_000 });
    expect(loadConfig({ USERTWIN_LLM_RETRIES: '0', USERTWIN_LLM_TIMEOUT_MS: '5000' })).toMatchObject({ llmRetries: 0, llmTimeoutMs: 5000 });
  });

  it.each(['-1', '11', '1.5', 'x'])('rejects USERTWIN_LLM_RETRIES=%s', (v) => {
    expect(() => loadConfig({ USERTWIN_LLM_RETRIES: v })).toThrow(/llmRetries must be an integer from 0 to 10/);
  });

  it.each(['0', '-5', '2.5', 'x'])('rejects USERTWIN_LLM_TIMEOUT_MS=%s', (v) => {
    expect(() => loadConfig({ USERTWIN_LLM_TIMEOUT_MS: v })).toThrow(/llmTimeoutMs must be a positive integer/);
  });
});
