const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const originalFetch = global.fetch;
afterEach(() => { global.fetch = originalFetch; });

test('defaults to SKO and supports both gateway environment names', () => {
  for (const [vars, expected] of [
    [{}, 'https://oauth.skoonline.org'],
    [{ OAUTH_GATEWAY_URL: 'https://legacy.example/' }, 'https://legacy.example'],
    [{ OAUTH_BASE_URL: 'https://central.example/', OAUTH_GATEWAY_URL: 'https://legacy.example' }, 'https://central.example'],
  ]) {
    const env = { ...process.env, OAUTH_BASE_URL: '', OAUTH_GATEWAY_URL: '', ...vars };
    const result = spawnSync(process.execPath, ['-e', "process.stdout.write(require('./src/config').oauth.gatewayUrl)"], { env, encoding: 'utf8' });
    assert.equal(result.status, 0);
    assert.equal(result.stdout, expected);
  }
});

test('verification uses configured gateway, reuses cache, and clears it', async () => {
  const auth = require('../src/services/auth');
  const config = require('../src/config');
  const token = 'synthetic-token';
  let calls = 0;
  global.fetch = async (url, options) => {
    calls++;
    assert.equal(url, config.oauth.gatewayUrl + '/auth/userinfo');
    assert.equal(options.headers.Authorization, 'Bearer ' + token);
    assert.equal(options.redirect, 'error');
    return { ok: true, json: async () => ({ user: { email: 'synthetic@example.org' } }) };
  };
  assert.ok(await auth.verifyToken(token));
  assert.ok(await auth.verifyToken(token));
  assert.equal(calls, 1);
  auth.invalidateToken(token);
  global.fetch = async () => ({ ok: false });
  assert.equal(await auth.verifyToken(token), null);
});

test('logout clears the local email token even when gateway is unavailable', async () => {
  const express = require('express');
  const auth = require('../src/services/auth');
  const app = express();
  app.use('/api/auth', require('../src/routes/auth'));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const token = 'synthetic-email-token';
  auth.cacheToken(token, { user: { email: 'synthetic@example.org' } });
  global.fetch = async () => { throw Error('synthetic outage'); };
  try {
    const response = await originalFetch(`http://127.0.0.1:${server.address().port}/api/auth/logout`, { method: 'DELETE', headers: { Authorization: 'Bearer ' + token } });
    assert.equal(response.status, 200);
    assert.equal(await auth.verifyToken(token), null);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test('Google login and email login use SKO account routes', async () => {
  const express = require('express');
  const config = require('../src/config');
  const app = express();
  app.use(express.json());
  app.use('/api/auth', require('../src/routes/auth'));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  try {
    const login = await originalFetch(origin + '/api/auth/login?redirect_uri=' + encodeURIComponent(origin + '/app.html'), { redirect: 'manual' });
    assert.equal(login.headers.get('cache-control'),'private, no-store');assert.equal(login.headers.get('referrer-policy'),'no-referrer');
    const target = new URL(login.headers.get('location'));
    assert.equal(target.origin, config.oauth.gatewayUrl);
    assert.equal(target.pathname, '/auth/google/login');
    assert.equal(target.searchParams.get('redirect_uri'), origin + '/app.html');
    global.fetch = async (url, options) => {
      assert.equal(url, config.oauth.gatewayUrl + '/user/login');
      assert.equal(options.redirect, 'error');
      assert.deepEqual(JSON.parse(options.body), { email: 'synthetic@example.org', password: 'synthetic-password' });
      return { status: 401, json: async () => ({ error: 'Invalid credentials' }) };
    };
    const email = await originalFetch(origin + '/api/auth/email-login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'synthetic@example.org', password: 'synthetic-password' }) });
    assert.equal(email.status, 401);
    assert.deepEqual(await email.json(), { error: 'Invalid credentials' });
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});
