import test from 'node:test';
import assert from 'node:assert/strict';
import { analyze } from '../src/analysis.js';
import { renderReport } from '../src/report.js';
import { PERSONAS } from '../src/personas.js';

const events = [
  { step: 1, url: 'http://a/', title: 'Home <x>', screenshot: 'AAAA', thought: 'where is "signup"?', confidence: 0.2,
    action: { type: 'click', element: 0 }, target: { id: 0, tag: 'a', text: 'Pricing', box: { x: 100, y: 50, w: 60, h: 20 } },
    point: { x: 130, y: 60 }, pageChanged: false, error: null },
  { step: 2, url: 'http://a/', title: 'Home', screenshot: 'BBBB', thought: 'no way', confidence: 0.1,
    action: { type: 'give_up', reason: 'cannot find signup' }, target: null, point: null, pageChanged: false, error: null },
];
const session = { url: 'http://a/', persona: PERSONAS.novice, task: 'sign <up>', outcome: 'gave_up', events };

test('renders a self-contained report with ranked problems and heatmap', () => {
  const html = renderReport(session, analyze(events, 'gave_up'));
  assert.match(html, /^<!doctype html>/);
  assert.match(html, /Ranked UX problems/);
  assert.match(html, /give-up/);
  assert.match(html, /class="hot"/);
  assert.match(html, /data:image\/png;base64,AAAA/);
  assert.doesNotMatch(html, /<script src|<link /);
});

test('escapes untrusted text', () => {
  const html = renderReport(session, analyze(events, 'gave_up'));
  assert.ok(!html.includes('sign <up>'));
  assert.ok(html.includes('sign &lt;up&gt;'));
  assert.ok(html.includes('Home &lt;x&gt;'));
});

test('empty findings still renders', () => {
  const html = renderReport({ ...session, outcome: 'done', events: [] }, analyze([], 'done'));
  assert.match(html, /No UX problems detected/);
});
