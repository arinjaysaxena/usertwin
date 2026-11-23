// A tiny signup flow with deliberate UX flaws, used to demo usertwin.
// Run: node examples/sample-app/server.js [port]   (default port 4173)
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';

const page = (title, body) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title>
<style>body{font:16px system-ui;margin:40px auto;max-width:640px;color:#222}
.btn{display:inline-block;padding:6px 10px;border:0;background:#eee;color:#bbb;font-size:11px;text-decoration:none}
.go{background:#2b6;color:#fff;padding:10px 18px;font-size:16px}
nav a{margin-right:14px;color:#888;font-size:12px}</style></head><body>${body}</body></html>`;

export const routes = {
  // Flaw: the primary call to action is a low-contrast tiny link labelled "Proceed".
  '/': () =>
    page('Acme Tasks', `<nav><a href="/pricing">Pricing</a><a href="/about">About</a><a href="/login">Sign in</a></nav>
<h1>Acme Tasks</h1><p>Synergize your workflow with our next-gen productivity paradigm.</p>
<a class="btn" href="/register">Proceed</a>`),
  '/pricing': () => page('Pricing', '<h1>Pricing</h1><p>Contact sales.</p><a href="/">Back</a>'),
  '/about': () => page('About', '<h1>About</h1><p>We are a company.</p>'),
  // Flaw: sign in is a dead end that never explains how to create an account.
  '/login': () =>
    page('Sign in', `<h1>Sign in</h1><form action="/login" method="post"><label>Email <input name="email"></label>
<button class="go">Sign in</button></form><p>Forgot password?</p>`),
  // Flaw: unlabeled fields, vague placeholder, button says "Submit".
  '/register': () =>
    page('Register', `<h1>Register</h1><form action="/register" method="post">
<input name="a" placeholder="Enter"><input name="b" placeholder="Enter" type="password">
<button class="go">Submit</button></form>`),
  // Flaw: the error does not say which field failed.
  '/register-error': () => page('Error', '<h1>Something went wrong</h1><a href="/register">Try again</a>'),
  '/welcome': () => page('Welcome', '<h1>Welcome aboard!</h1><p>Your account is ready.</p>'),
};

export function handle(req, res) {
  const path = new URL(req.url, 'http://x').pathname;
  if (req.method === 'POST' && path === '/register') {
    res.writeHead(303, { Location: '/register-error' }).end();
    return;
  }
  const route = routes[path];
  if (!route) {
    res.writeHead(404, { 'content-type': 'text/html' }).end(page('Not found', '<h1>404</h1>'));
    return;
  }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(route());
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const port = Number(process.argv[2] ?? 4173);
  createServer(handle).listen(port, () => console.log(`sample app on http://localhost:${port}`));
}
