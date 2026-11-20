import test from 'node:test';
import assert from 'node:assert/strict';
import { createLlm, imagePart } from '../src/llm.js';

const cfg = { baseUrl: 'http://llm/v1', model: 'm', apiKey: 'k' };
const ok = (content) => ({ ok: true, json: async () => ({ choices: [{ message: { content } }] }) });

test('posts an OpenAI-compatible request and returns the text', async () => {
  let seen;
  const llm = createLlm(cfg, async (url, init) => {
    seen = { url, init };
    return ok('hello');
  });
  const out = await llm.chat([{ role: 'user', content: [imagePart('AAA')] }]);
  assert.equal(out, 'hello');
  assert.equal(seen.url, 'http://llm/v1/chat/completions');
  assert.equal(seen.init.headers.authorization, 'Bearer k');
  const body = JSON.parse(seen.init.body);
  assert.equal(body.model, 'm');
  assert.match(body.messages[0].content[0].image_url.url, /^data:image\/png;base64,AAA$/);
});

test('surfaces HTTP errors with status', async () => {
  const llm = createLlm(cfg, async () => ({ ok: false, status: 500, text: async () => 'boom' }));
  await assert.rejects(llm.chat([]), /500.*boom/);
});

test('rejects responses without content', async () => {
  const llm = createLlm(cfg, async () => ({ ok: true, json: async () => ({ choices: [] }) }));
  await assert.rejects(llm.chat([]), /no message content/);
});
