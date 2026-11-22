import test from 'node:test';
import assert from 'node:assert/strict';
import { analyze, detectFindings, rankFindings, buildHeatmap } from '../src/analysis.js';

const target = (text, x = 100, y = 100) => ({ id: 0, tag: 'button', text, box: { x, y, w: 40, h: 20 } });
const ev = (step, over = {}) => ({
  step, url: 'http://a/', title: 't', thought: 'hm', confidence: 0.9,
  action: { type: 'click', element: 0 }, target: target('Go'), point: { x: 120, y: 110 },
  pageChanged: true, error: null, ...over,
});

test('flags wrong clicks that change nothing', () => {
  const f = detectFindings([ev(1, { pageChanged: false })], 'budget');
  assert.ok(f.some((x) => x.kind === 'wrong-click' && /"Go"/.test(x.message)));
});

test('flags low-confidence hesitation but not confident steps', () => {
  const f = detectFindings([ev(1, { confidence: 0.2 }), ev(2, { url: 'http://a/2' })], 'done');
  assert.equal(f.filter((x) => x.kind === 'hesitation').length, 1);
});

test('flags loops on repeated identical actions', () => {
  const f = detectFindings([ev(1), ev(2), ev(3)], 'done');
  assert.equal(f.filter((x) => x.kind === 'loop').length, 2);
});

test('give up and budget exhaustion are reported', () => {
  const gave = detectFindings([ev(1, { action: { type: 'give_up', reason: 'no signup' }, target: null })], 'gave_up');
  assert.equal(gave[0].kind, 'give-up');
  assert.match(gave[0].message, /no signup/);
  const budget = detectFindings([ev(1)], 'budget');
  assert.ok(budget.some((x) => x.kind === 'dead-end'));
});

test('clean successful session has no findings', () => {
  assert.deepEqual(detectFindings([ev(1), ev(2, { url: 'http://a/2', action: { type: 'done' }, target: null })], 'done'), []);
});

test('ranking dedupes by key and multiplies severity by count', () => {
  const f = detectFindings([ev(1, { pageChanged: false }), ev(2, { pageChanged: false, confidence: 0.9 })], 'done');
  const ranked = rankFindings(f);
  const wrong = ranked.find((r) => r.kind === 'wrong-click');
  assert.equal(wrong.count, 2);
  assert.equal(wrong.score, 6);
  assert.equal(ranked[0].score >= ranked.at(-1).score, true);
});

test('heatmap bins weights and ignores off-screen points', () => {
  const hm = buildHeatmap([
    { severity: 3, point: { x: 10, y: 10 } },
    { severity: 2, point: { x: 20, y: 30 } },
    { severity: 5, point: { x: 5000, y: 5 } },
    { severity: 1, point: null, box: { x: 800, y: 400, w: 40, h: 40 } },
  ]);
  assert.equal(hm.cells.find((c) => c.col === 0 && c.row === 0).weight, 5);
  assert.equal(hm.cells.length, 2);
  assert.equal(hm.max, 5);
});

test('analyze bundles findings, ranking and heatmap', () => {
  const r = analyze([ev(1, { pageChanged: false })], 'budget');
  assert.ok(r.findings.length && r.ranked.length && r.heatmap.cells.length);
});
