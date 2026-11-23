import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { listPersonas } from '../src/personas.js';
import { USAGE } from '../src/cli.js';

const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');

test('README documents every built-in persona and the core env vars', () => {
  for (const p of listPersonas()) assert.ok(readme.includes(p.id), p.id);
  for (const v of ['USERTWIN_BASE_URL', 'USERTWIN_MODEL', 'USERTWIN_API_KEY']) assert.ok(readme.includes(v), v);
});

test('README sections and CLI usage stay in sync', () => {
  for (const h of ['## Install', '## Usage', '## How it works', '## Roadmap']) assert.ok(readme.includes(h), h);
  for (const flag of ['--persona', '--out', '--max-steps', '--json']) {
    assert.ok(readme.includes(flag) && USAGE.includes(flag), flag);
  }
});
