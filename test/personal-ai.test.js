const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { AIStore } = require('../src/services/aiStore');
function bucket() {
  const values = new Map(); let counter = 0;
  return { values, file(path) { return {
    async save(data, options) {
      const expected = options.preconditionOpts?.ifGenerationMatch;
      if (expected !== undefined && String(expected) !== String(values.get(path)?.generation || 0)) throw Object.assign(Error('precondition'), { code: 412 });
      values.set(path, { data, generation: String(++counter) });
    },
    async download() { if (!values.has(path)) throw Object.assign(Error('absent'), { code: 404 }); return [Buffer.from(values.get(path).data)]; },
    async getMetadata() { if (!values.has(path)) throw Object.assign(Error('absent'), { code: 404 }); return [{ generation: values.get(path).generation }]; },
    async delete(options = {}) {
      if (!values.has(path)) throw Object.assign(Error('absent'), { code: 404 });
      if (options.ifGenerationMatch !== undefined && String(options.ifGenerationMatch) !== values.get(path).generation) throw Object.assign(Error('precondition'), { code: 412 });
      values.delete(path);
    },
  }; } };
}
const key = crypto.randomBytes(32).toString('hex');
const storage = bucket();
const store = new AIStore({ key, bucket: storage });
require('../src/services/aiStore').getStore = () => store;
const transport = require('../src/vendor/sko/direct-execution');
let providerCalls = 0;
let providerResult = { content: 'Synthetic answer', usage: { input: 10, output: 5 }, state: 'completed' };
transport.directComplete = async (record, body, onChunk) => {
  providerCalls++;
  assert.ok(body.maxTokens <= record.connection.maxTokens);
  if (providerResult instanceof Error) throw providerResult;
  if (onChunk) await onChunk('Synthetic answer');
  return providerResult;
};
const ai = require('../src/services/personalAI');
const context = require('../src/services/aiContext');
const record = owner => ({ version: 1, appId: 'ncm-test', execution: 'direct', credentialStorage: 'application', expiresAt: null, connection: { id: owner + '-model', apiKey: 'synthetic-secret', provider: 'openai', endpoint: 'https://api.openai.com/v1', model: 'synthetic-model', capability: 'text', maxTokens: 2000 } });
const originalEnv = { ...process.env };
afterEach(() => { process.env = { ...originalEnv }; providerCalls = 0; providerResult = { content: 'Synthetic answer', usage: { input: 10, output: 5 }, state: 'completed' }; });
function enable() {
  Object.assign(process.env, { GENAI_ENABLED: 'true', PROXY_CLIENT_ID: 'ncm-test', PROXY_CLIENT_SECRET: 'synthetic-client', GENAI_TOKEN_ENCRYPTION_KEY: key, GENAI_CALLBACK_URL: 'https://app.example/api/ai/callback' });
}

test('credentials persist encrypted and cannot be moved between users or records', async () => {
  await store.put('alice', 'configuration', record('alice'));
  const raw = [...storage.values.values()].map(x => x.data).join('');
  assert.ok(!raw.includes('synthetic-secret'));
  const restarted = new AIStore({ key, bucket: storage });
  assert.deepEqual(await restarted.get('alice', 'configuration'), record('alice'));
  assert.equal(await restarted.get('bob', 'configuration'), null);
  const sealed = store.seal('alice', 'configuration', record('alice'));
  assert.throws(() => store.open('bob', 'configuration', sealed));
  assert.throws(() => store.open('alice', 'other', sealed));
});

test('one-use transactions and stale callbacks cannot restore disconnected keys', async () => {
  await store.put('pending', 'state', { verifier: 'synthetic' }, true);
  const attempts = await Promise.all([store.consume('pending', 'state'), store.consume('pending', 'state')]);
  assert.equal(attempts.filter(Boolean).length, 1);
  await store.put('alice', 'configuration', record('alice'));
  const generation = await store.generation('alice', 'configuration');
  await store.put('alice', 'configuration', { disconnected: true });
  await assert.rejects(store.put('alice', 'configuration', record('alice'), false, generation));
});

test('generation uses only the authenticated owner configuration and records usage before returning', async () => {
  enable();
  await store.put('alice', 'configuration', record('alice'));
  await store.put('bob', 'configuration', record('bob'));
  let chunks = '';
  const responses = await Promise.all(['alice', 'bob'].map(owner => context.run({ owner }, () => ai.generate('Synthetic prompt', { maxTokens: 3000, onChunk: text => { chunks += text; } }))));
  assert.equal(providerCalls, 2);
  assert.equal(responses[0].model, 'synthetic-model');
  assert.ok(chunks);
  for (let i = 0; i < responses.length; i++) {
    const receipt = await store.get(['alice', 'bob'][i], 'operations/' + responses[i].requestId);
    assert.equal(receipt.state, 'completed');
    assert.deepEqual(receipt.usage, { input: 10, output: 5 });
  }
});

test('missing configuration and hosted/nonconsenting handoffs never use app keys', async () => {
  enable();
  await assert.rejects(context.run({ owner: 'missing' }, () => ai.generate('Synthetic prompt')), /Connect Your AI/);
  assert.throws(() => ai.validate({ ...record('alice'), credentialStorage: 'lease' }, 'ncm-test'));
  assert.throws(() => ai.validate({ ...record('alice'), appId: 'other-app' }, 'ncm-test'));
  assert.throws(() => ai.validate({ ...record('alice'), connection: { ...record('alice').connection, id: 'hosted:funded' } }, 'ncm-test'));
  assert.equal(providerCalls, 0);
});

test('a paid provider failure is attempted once and leaves a durable uncertain receipt', async () => {
  enable();
  await store.put('failure-user', 'configuration', record('failure-user'));
  providerResult = Error('Synthetic provider failure with secret that must not propagate');
  await assert.rejects(context.run({ owner: 'failure-user' }, () => ai.generate('Synthetic prompt')), /No automatic retry/);
  assert.equal(providerCalls, 1);
  const receipts = [];
  for (const [path, value] of storage.values) if (path.includes('/operations/')) {
    const ownerHash = crypto.createHash('sha256').update('failure-user').digest('hex');
    if (path.includes(ownerHash)) receipts.push(store.open('failure-user', 'operations/' + path.split('/').pop().replace('.json', ''), value.data));
  }
  assert.equal(receipts.length, 1);
  assert.equal(receipts[0].state, 'uncertain');
  assert.equal(receipts[0].usage, null);
});

test('AI setup binds SSO to the app user, imports credentials server-side and rejects callback replay', async () => {
  enable();
  const express = require('express');
  const ai = require('../src/services/personalAI');
  const auth = require('../src/services/auth');
  const saved = ai.client;
  const token = 'synthetic-setup-token';
  auth.cacheToken(token, { user: { email: 'setup@example.org' } });
  const state = crypto.randomBytes(32).toString('base64url');
  ai.client = () => ({
    link: () => ({ state, verifier: 'synthetic-verifier', url: 'https://oauth.skoonline.org/genai/connect?code_challenge=synthetic' }),
    request: async (path, request) => {
      assert.equal(path, '/services/sso/start');
      assert.equal(request.body.expected_email, 'setup@example.org');
      assert.equal(request.body.email_token, token);
      assert.equal(request.body.credential_storage, 'application');
      return { action: 'https://oauth.skoonline.org/genai/services/sso/consume', ticket: 'synthetic-ticket' };
    },
    exchange: async options => { assert.equal(options.verifier, 'synthetic-verifier'); return { access_token: 'synthetic-grant' }; },
    exportConnection: async () => record('setup'),
  });
  const app = express(); app.use(express.json()); app.use('/api/ai', require('../src/routes/ai'));
  const server = app.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  try {
    const rejected = await fetch(origin + '/api/ai/connect', { method: 'POST', headers: { Authorization: 'Bearer ' + token, Origin: 'https://other.example' } });
    assert.equal(rejected.status, 403);
    const response = await fetch(origin + '/api/ai/connect', { method: 'POST', headers: { Authorization: 'Bearer ' + token, Origin: 'https://app.example' } });
    assert.equal(response.status, 200);
    const cookie = response.headers.get('set-cookie').split(';')[0];
    const callback = await fetch(origin + '/api/ai/callback?code=synthetic-code&state=' + state, { headers: { Cookie: cookie } });
    assert.equal(callback.status, 200);
    assert.match(await callback.text(), /sko-link-result/);
    const status = await fetch(origin + '/api/ai/status', { headers: { Authorization: 'Bearer ' + token } });
    const metadata = await status.json(); assert.equal(metadata.linked, true);
    assert.equal(JSON.stringify(metadata).includes('synthetic-secret'), false);
    const replay = await fetch(origin + '/api/ai/callback?code=synthetic-code&state=' + state, { headers: { Cookie: cookie } });
    assert.equal(replay.status, 403);
    const disconnected = await fetch(origin + '/api/ai/connection', { method: 'DELETE', headers: { Authorization: 'Bearer ' + token, Origin: 'https://app.example' } });
    assert.equal(disconnected.status, 200);
    assert.deepEqual(await store.get('setup@example.org', 'configuration'), { disconnected: true });
  } finally { ai.client = saved; await new Promise(resolve => server.close(resolve)); }
});

test('Google sign-in uses confidential OAuth while paid AI is disabled and retains proof for later AI setup', async () => {
  enable(); delete process.env.GENAI_ENABLED;
  const express = require('express');
  const ai = require('../src/services/personalAI');
  assert.equal(ai.enabled(),false);assert.throws(()=>ai.settings(),/configuration/);assert.ok(ai.settings(true));
  const original = ai.client;
  const app = express(); app.use(express.json()); app.use('/api/auth', require('../src/routes/auth'));
  let state, challenge;
  ai.client = () => ({ request: async (path, request) => {
    if (path === '/services/oauth/start') {
      state = request.body.state; challenge = request.body.code_challenge;
      return { url: 'https://oauth.skoonline.org/genai/services/oauth/authorize?ticket=synthetic' };
    }
    assert.equal(path, '/services/oauth/token');
    assert.equal(crypto.createHash('sha256').update(request.body.code_verifier).digest('base64url'), challenge);
    return { user: { sub: 'verified-subject', provider: 'google', email: 'google@example.org', emailVerified: true }, sso_receipt: 'synthetic-receipt', sso_expires_in:90 };
  } });
  const server = app.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  try {
    const start = await fetch(origin + '/api/auth/login', { redirect: 'manual' });
    assert.equal(start.status, 302);
    const cookie = start.headers.get('set-cookie').split(';')[0];
    const callback = await fetch(origin + '/api/auth/oauth/callback?state=' + state + '&code=synthetic', { headers: { Cookie: cookie }, redirect: 'manual' });
    assert.equal(callback.status, 302);
    const token = new URLSearchParams(callback.headers.get('location').split('#')[1]).get('auth_token');
    assert.match(token, /^ncm_/);
    const savedSession=await store.get('sessions',require('../src/services/skoLogin').hash(token));assert.equal(savedSession.receipt,'synthetic-receipt');assert.ok(savedSession.receiptExpiresAt>Date.now());assert.ok(savedSession.receiptExpiresAt<Date.now()+91000);
    const me = await fetch(origin + '/api/auth/me', { headers: { Authorization: 'Bearer ' + token } });
    assert.equal((await me.json()).user.email, 'google@example.org');
    const logout = await fetch(origin + '/api/auth/logout', { method: 'DELETE', headers: { Authorization: 'Bearer ' + token } });
    assert.equal(logout.status, 200);
    const expired = await fetch(origin + '/api/auth/me', { headers: { Authorization: 'Bearer ' + token } });
    assert.equal(expired.status, 401);
  } finally { ai.client = original; await new Promise(resolve => server.close(resolve)); }
});

test('bounded scheduling admits other users while one user is at capacity', async () => {
  const Scheduler = require('../src/services/aiConcurrency');
  const queue = new Scheduler(2, 2);
  const releaseA = await queue.acquire('a', 1);
  let aReady = false;
  const waitingA = queue.acquire('a', 1).then(release => { aReady = true; return release; });
  const releaseB = await queue.acquire('b', 1);
  assert.equal(aReady, false);
  assert.equal(queue.total, 2);
  const waitingB = queue.acquire('b', 1);
  await assert.rejects(queue.acquire('c', 1), /queue is full/);
  releaseA(); (await waitingA)(); releaseB(); (await waitingB)();
  assert.equal(queue.total, 0);
});

test('unknown usage remains unknown in durable receipts', async () => {
  enable(); await store.put('unknown', 'configuration', record('unknown'));
  providerResult = { content: 'Synthetic answer', usage: null, state: 'uncertain' };
  const result = await context.run({ owner: 'unknown' }, () => ai.generate('Synthetic'));
  const receipt = await store.get('unknown', 'operations/' + result.requestId);
  assert.equal(receipt.usage, null); assert.equal(receipt.state, 'uncertain');
});

test('registered clients refuse legacy native password forwarding and expose the normal central email entry',async()=>{
  enable();delete process.env.GENAI_ENABLED;
  const express=require('express'),original=global.fetch;let calls=0;
  global.fetch=async()=>{calls++;throw Error('must not forward credentials')};
  const app=express();app.use(express.json());app.use('/api/auth',require('../src/routes/auth'));
  const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));const base='http://127.0.0.1:'+server.address().port;
  try{
    const response=await original(base+'/api/auth/email-login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:'smtp@example.test',password:'synthetic-password'})});assert.equal(response.status,409);assert.equal((await response.json()).loginUrl,'/api/auth/login?method=email');assert.equal(calls,0);
    const config=await original(base+'/api/auth/config');assert.equal((await config.json()).centralEmailEnabled,true);
  }finally{global.fetch=original;await new Promise(resolve=>server.close(resolve))}
});

test('confirmed personal credit refusal remains typed and blocks later calls in the same analysis context',async()=>{
  enable();await store.put('credit-fixture','configuration',record('credit-fixture'));
  providerResult=Object.assign(Error('fixture private detail'),{code:'provider_credit_exhausted',status:402,retryable:false});
  await context.run({owner:'credit-fixture'},async()=>{
    for(let n=0;n<2;n++)await assert.rejects(ai.generate('Synthetic'),error=>error.code==='provider_credit_exhausted'&&error.status===402&&error.retryable===false&&!error.message.includes('fixture private'));
  });
  assert.equal(providerCalls,1);
  providerResult={content:'Synthetic restored connection',usage:{input:1,output:1},state:'completed'};
  const restored=await context.run({owner:'credit-fixture'},()=>ai.generate('Synthetic'));
  assert.equal(restored.content,'Synthetic restored connection');assert.equal(providerCalls,2);
});
