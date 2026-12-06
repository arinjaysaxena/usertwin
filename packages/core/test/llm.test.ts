import { describe, expect, it } from 'vitest';
import { LlmError, createLlm, imagePart } from '../src/index.js';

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
    const llm = createLlm(cfg, () =>
      Promise.resolve({ ok: false, status: 500, json: () => Promise.resolve({}), text: () => Promise.resolve('boom') }),
    );
    const err = await llm.chat([]).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(LlmError);
    expect((err as LlmError).status).toBe(500);
    expect((err as LlmError).message).toMatch(/500.*boom/);
  });

  it('wraps transport failures', async () => {
    const llm = createLlm(cfg, () => Promise.reject(new Error('ECONNREFUSED')));
    await expect(llm.chat([])).rejects.toThrow(/could not be sent: ECONNREFUSED/);
  });

  it('rejects responses without text content', async () => {
    const llm = createLlm(cfg, () => Promise.resolve({ ...ok(null), json: () => Promise.resolve({ choices: [] }) }));
    await expect(llm.chat([])).rejects.toThrow(/no message content/);
  });
});
