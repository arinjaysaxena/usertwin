import test from 'node:test';
import assert from 'node:assert/strict';
import { getPersona, listPersonas } from '../src/personas.js';

test('ships exactly three built-in personas with required fields', () => {
  const all = listPersonas();
  assert.equal(all.length, 3);
  for (const p of all) {
    assert.ok(p.id && p.name && p.description);
    assert.ok(p.patience > 0);
    assert.ok(p.traits.length >= 3);
  }
});

test('getPersona rejects unknown ids and lists the options', () => {
  assert.equal(getPersona('novice').id, 'novice');
  assert.throws(() => getPersona('nope'), /Available: novice, skimmer, low-vision/);
});
