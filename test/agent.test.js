import test from 'node:test';
import assert from 'node:assert/strict';
import { runAgent } from '../src/agent.js';
import { buildMessages } from '../src/prompt.js';
import { PERSONAS } from '../src/personas.js';

function mockDriver(pages) {
  let i = 0;
  const calls = [];
  return {
    calls,
    async goto() {},
    async observe() {
      return pages[Math.min(i, pages.length - 1)];
    },
    async click(id) {
      calls.push(['click', id]);
      i++;
      return { x: 10, y: 20 };
    },
    async type(id, text) {
      calls.push(['type', id, text]);
      return { x: 1, y: 2 };
    },
    async scroll() {},
    async back() {},
    async wait() {},
  };
}
const page = (url, n = 2) => ({
  url,
  title: url,
  screenshot: 'AAA',
  elements: Array.from({ length: n }, (_, id) => ({ id, tag: 'button', text: `b${id}`, box: { x: 0, y: 0, w: 5, h: 5 } })),
});
const scripted = (...replies) => {
  let n = 0;
  return { async chat() { return replies[n++]; } };
};
const persona = PERSONAS.novice;

test('runs until done and records click point and page change', async () => {
  const driver = mockDriver([page('http://a/'), page('http://a/next')]);
  const llm = scripted(
    '{"thought":"big button","confidence":0.9,"action":"click","element":1}',
    '{"thought":"finished","action":"done","reason":"ok"}',
  );
  const { events, outcome } = await runAgent({ driver, llm, persona, task: 't', url: 'http://a/' });
  assert.equal(outcome, 'done');
  assert.equal(events.length, 2);
  assert.deepEqual(events[0].point, { x: 10, y: 20 });
  assert.equal(events[0].pageChanged, true);
  assert.equal(events[0].target.text, 'b1');
});

test('flags clicks that change nothing', async () => {
  const same = page('http://a/');
  const driver = { ...mockDriver([same]), async click() { return { x: 1, y: 1 }; } };
  const llm = scripted('{"action":"click","element":0}', '{"action":"give_up","reason":"lost"}');
  const { events, outcome } = await runAgent({ driver, llm, persona, task: 't', url: 'http://a/' });
  assert.equal(outcome, 'gave_up');
  assert.equal(events[0].pageChanged, false);
});

test('stops at the step budget', async () => {
  const driver = mockDriver([page('http://a/')]);
  const llm = { async chat() { return '{"action":"scroll","direction":"down"}'; } };
  const { events, outcome } = await runAgent({ driver, llm, persona, task: 't', url: 'u', maxSteps: 3 });
  assert.equal(outcome, 'budget');
  assert.equal(events.length, 3);
});

test('retries unparseable replies with a correction, then errors', async () => {
  const driver = mockDriver([page('http://a/')]);
  const seen = [];
  const llm = { async chat(m) { seen.push(m); return 'nope'; } };
  const { events, outcome } = await runAgent({ driver, llm, persona, task: 't', url: 'u' });
  assert.equal(outcome, 'error');
  assert.equal(seen.length, 3);
  assert.match(seen[1][1].content[0].text, /last reply was rejected/);
  assert.match(events[0].error, /No JSON/);
});

test('records driver failures as event errors and continues', async () => {
  const driver = { ...mockDriver([page('http://a/')]), async click() { throw new Error('not visible'); } };
  const llm = scripted('{"action":"click","element":0}', '{"action":"give_up","reason":"x"}');
  const { events } = await runAgent({ driver, llm, persona, task: 't', url: 'u' });
  assert.equal(events[0].error, 'not visible');
});

test('prompt includes persona, task, elements and image', () => {
  const msgs = buildMessages({ persona, task: 'sign up', observation: page('http://a/'), history: [] });
  assert.match(msgs[0].content, /sign up/);
  assert.match(msgs[0].content, new RegExp(persona.name));
  const user = msgs[1].content;
  assert.match(user[0].text, /\[1\] button "b1"/);
  assert.equal(user[1].type, 'image_url');
});
