import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { handle, routes } from '../examples/sample-app/server.js';

const withServer = async (fn) => {
  const server = createServer(handle);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    await fn(`http://127.0.0.1:${server.address().port}`);
  } finally {
    server.close();
  }
};

test('every route renders an html page', () => {
  for (const [path, render] of Object.entries(routes)) assert.match(render(), /<h1>/, path);
});

test('sample app serves the flawed signup flow on localhost', async () => {
  await withServer(async (base) => {
    const home = await fetch(base + '/');
    assert.equal(home.status, 200);
    assert.match(await home.text(), /Proceed/);
    const missing = await fetch(base + '/nope');
    assert.equal(missing.status, 404);
  });
});

test('registering always fails with an unhelpful error', async () => {
  await withServer(async (base) => {
    const res = await fetch(base + '/register', { method: 'POST', redirect: 'manual' });
    assert.equal(res.status, 303);
    assert.equal(res.headers.get('location'), '/register-error');
  });
});
