import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { main, exitCodeFor } from '../src/cli.js';

const shot = { url: 'http://a/', title: 'A', screenshot: 'AAA', elements: [{ id: 0, tag: 'button', text: 'Go', box: { x: 1, y: 1, w: 9, h: 9 } }] };
const fakeDeps = (...replies) => {
  let n = 0;
  let closed = false;
  return {
    get closed() { return closed; },
    llm: { async chat() { return replies[n++]; } },
    createDriver: async () => ({
      async goto() {}, async observe() { return shot; }, async click() { return { x: 5, y: 5 }; },
      async close() { closed = true; },
    }),
  };
};
const capture = () => {
  const lines = [];
  return { lines, out: (s) => lines.push(s), err: (s) => lines.push(s) };
};

test('personas lists built-ins', async () => {
  const c = capture();
  assert.equal(await main(['personas'], c), 0);
  assert.equal(c.lines.length, 4);
});

test('run writes report and summary, exits 1 when the user gives up', async () => {
  const dir = join(mkdtempSync(join(tmpdir(), 'ut-')), 'out');
  const c = capture();
  const deps = fakeDeps('{"thought":"hm","confidence":0.3,"action":"click","element":0}',
    '{"thought":"nope","action":"give_up","reason":"lost"}');
  const code = await main(['run', 'http://a/', '--task', 'sign up', '--out', dir, '--json'], { ...c, deps });
  assert.equal(code, 1);
  assert.ok(deps.closed);
  assert.ok(existsSync(join(dir, 'report.html')));
  const summary = JSON.parse(readFileSync(join(dir, 'summary.json'), 'utf8'));
  assert.equal(summary.outcome, 'gave_up');
  assert.ok(summary.problems.length > 0);
  assert.equal(JSON.parse(c.lines.join('\n')).persona, 'novice');
});

test('exit 0 when the task is completed', async () => {
  const dir = join(mkdtempSync(join(tmpdir(), 'ut-')), 'out');
  const deps = fakeDeps('{"thought":"done","action":"done","reason":"ok"}');
  assert.equal(await main(['run', 'http://a/', '--task', 't', '--out', dir], { ...capture(), deps }), 0);
});

test('usage errors exit 2 with a helpful message', async () => {
  for (const argv of [['run'], ['run', 'http://a/'], ['run', 'http://a/', '--task', 't', '--persona', 'nope'], ['bogus']]) {
    const c = capture();
    assert.equal(await main(argv, c), 2, argv.join(' '));
    assert.ok(c.lines.length > 0);
  }
});

test('exitCodeFor maps outcomes', () => {
  assert.deepEqual(['done', 'gave_up', 'budget', 'error'].map(exitCodeFor), [0, 1, 1, 2]);
});
