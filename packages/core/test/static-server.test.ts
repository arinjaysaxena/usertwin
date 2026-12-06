import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resolveInside, serveStatic, type StaticServer } from '../src/index.js';

let server: StaticServer;
beforeAll(async () => {
  const root = await mkdtemp(join(tmpdir(), 'ut-static-'));
  await mkdir(join(root, 'app'));
  await writeFile(join(root, 'app', 'index.html'), '<h1>hi</h1>');
  await writeFile(join(root, 'app', 'data.json'), '{"a":1}');
  await writeFile(join(root, 'secret.txt'), 'top');
  server = await serveStatic(join(root, 'app'));
});
afterAll(async () => {
  await server.close();
});

describe('serveStatic', () => {
  it('serves index.html for the root and sets content types', async () => {
    const res = await fetch(server.url + '/');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/html');
    expect(await res.text()).toBe('<h1>hi</h1>');
    expect((await fetch(server.url + '/data.json')).headers.get('content-type')).toContain('application/json');
  });
  it('404s unknown files and 405s writes', async () => {
    expect((await fetch(server.url + '/missing.html')).status).toBe(404);
    expect((await fetch(server.url + '/', { method: 'POST' })).status).toBe(405);
  });
  it('supports HEAD without a body', async () => {
    const res = await fetch(server.url + '/', { method: 'HEAD' });
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('');
  });
  it('refuses to escape the root', async () => {
    const res = await fetch(server.url + '/%2e%2e/secret.txt');
    expect([403, 404]).toContain(res.status);
    expect(await res.text()).not.toBe('top');
  });
});

describe('resolveInside', () => {
  it('confines traversal and rejects NUL bytes and bad encodings', () => {
    const root = resolve('/srv/www');
    expect(resolveInside(root, '/a/b.html')).toBe(resolve(root, 'a/b.html'));
    // Traversal segments are normalised away, so the result can never leave the root.
    expect(resolveInside(root, '/../etc/passwd')).toBe(resolve(root, 'etc/passwd'));
    expect(resolveInside(root, '/%2e%2e/x')).toBe(resolve(root, 'x'));
    expect(resolveInside(root, '/a%00b')).toBeUndefined();
    expect(resolveInside(root, '/%E0%A4%A')).toBeUndefined();
  });
});
