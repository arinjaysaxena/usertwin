import test from 'node:test';
import assert from 'node:assert/strict';
import { parseAction } from '../src/actions.js';

test('parses a click from fenced JSON with surrounding prose', () => {
  const r = parseAction('Sure!\n```json\n{"thought":"big blue button","action":"click","element":3,"confidence":0.9}\n```');
  assert.deepEqual(r.action, { type: 'click', element: 3 });
  assert.equal(r.thought, 'big blue button');
  assert.equal(r.confidence, 0.9);
});

test('handles braces inside strings and clamps confidence', () => {
  const r = parseAction('{"thought":"what is {this}?","action":"scroll","direction":"up","confidence":4}');
  assert.equal(r.thought, 'what is {this}?');
  assert.deepEqual(r.action, { type: 'scroll', direction: 'up' });
  assert.equal(r.confidence, 1);
});

test('type requires element and text', () => {
  assert.deepEqual(parseAction('{"action":"type","element":1,"text":"bob"}').action, {
    type: 'type', element: 1, text: 'bob',
  });
  assert.throws(() => parseAction('{"action":"type","element":1}'), /string "text"/);
  assert.throws(() => parseAction('{"action":"click"}'), /integer "element"/);
});

test('give_up keeps a reason; defaults fill in', () => {
  const r = parseAction('{"action":"give_up","reason":"cannot find signup"}');
  assert.equal(r.action.reason, 'cannot find signup');
  assert.equal(r.confidence, 0.5);
});

test('rejects garbage with correction-friendly messages', () => {
  assert.throws(() => parseAction('no json here'), /No JSON/);
  assert.throws(() => parseAction('{"action":"teleport"}'), /Unknown action "teleport"/);
  assert.throws(() => parseAction('{bad json}'), /Invalid JSON/);
});
