'use strict';
// Thin app-owned configuration adapter. The gateway owns the Profile & AI UI
// and validates app-scoped model choices. Provider calls remain outside here.
const crypto = require('node:crypto');
const hash = value => crypto.createHash('sha256').update(String(value)).digest('hex');
const fault = (message, status = 409) => Object.assign(new Error(message), { status });
const capabilities = ['text'];
function createStudioAI({ config, read, mutate, fetchImpl = fetch, now = Date.now }) {
  const basic = () => 'Basic ' + Buffer.from(config.clientId + ':' + config.clientSecret).toString('base64');
  const key = (kind, owner) => kind + '/' + hash(config.clientId + ':' + owner);
  function seal(owner, value) {
    const iv = crypto.randomBytes(12), cipher = crypto.createCipheriv('aes-256-gcm', Buffer.from(config.encryptionKey, 'hex'), iv);
    cipher.setAAD(Buffer.from(owner));
    return { iv: iv.toString('base64'), body: Buffer.concat([cipher.update(JSON.stringify(value)), cipher.final()]).toString('base64'), tag: cipher.getAuthTag().toString('base64') };
  }
  function unseal(owner, value) {
    const decipher = crypto.createDecipheriv('aes-256-gcm', Buffer.from(config.encryptionKey, 'hex'), Buffer.from(value.iv, 'base64'));
    decipher.setAAD(Buffer.from(owner)); decipher.setAuthTag(Buffer.from(value.tag, 'base64'));
    return JSON.parse(Buffer.concat([decipher.update(Buffer.from(value.body, 'base64')), decipher.final()]).toString());
  }
  async function request(path, { token, body, method = body ? 'POST' : 'GET' } = {}) {
    if (!config.configured) throw fault('The administrator must complete this app’s Studio AI registration.', 503);
    const response = await fetchImpl(config.origin + '/genai' + path, {
      method, redirect: 'error', signal: AbortSignal.timeout(30000),
      headers: { 'Content-Type': 'application/json', 'X-Client-Authorization': basic(), Authorization: token ? 'Bearer ' + token : basic() },
      ...(body ? { body: JSON.stringify(body) } : {})
    });
    if (!response.ok) throw fault('Studio AI could not complete the request. Refresh or reconnect your authorization.', response.status);
    return response.json();
  }
  async function consume(kind, owner, session, state, proof, code) {
    if (typeof state !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(state) || state !== proof || typeof code !== 'string' || !code || code.length > 256) throw fault('AI setup state did not match. Start again.', 403);
    let transaction;
    await mutate(key('pending', state), old => {
      if (!old || old.kind !== kind || old.used || old.owner !== owner || old.session !== hash(session) || old.expires <= now()) throw fault('AI setup expired or belongs to another account.', 403);
      transaction = { ...old, verifier: unseal(state, old.sealed) };
      return { ...old, used: true, sealed: null };
    });
    return transaction;
  }
  async function beginIdentity(owner, email, session) {
    if (!config.configured) throw fault('The administrator must complete this app’s Studio AI registration.', 503);
    const state = crypto.randomBytes(32).toString('base64url'), verifier = crypto.randomBytes(32).toString('base64url');
    await mutate(key('pending', state), old => { if (old) throw fault('Start setup again.'); return { kind: 'identity', owner, email: email.trim().toLowerCase(), session: hash(session), expires: now() + 600000, used: false, sealed: seal(state, verifier) }; });
    const result = await request('/services/oauth/start', { body: { state, redirect_uri: config.identityCallback, code_challenge: crypto.createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256', login_method: 'email', expected_email: email.trim().toLowerCase() } });
    const url = new URL(result.url);
    if (url.origin !== config.origin || url.username || url.password || url.hash || !['/genai/auth/email', '/genai/auth/login', '/genai/services/oauth/authorize'].includes(url.pathname)) throw fault('Invalid Studio sign-in destination.', 502);
    return { state, url: url.href };
  }
  async function inspectIdentity(identity) {
    if (!identity || identity.expires <= now()) throw fault('Sign in to the same Studio account again.', 401);
    const inspected = await request('/services/oauth/introspect', { body: { studio_session: identity.handle } });
    if (inspected.active !== true || inspected.iss !== config.origin || inspected.aud !== config.clientId || inspected.sub !== identity.subject || !Number.isFinite(inspected.exp) || inspected.exp * 1000 <= now()) throw fault('Studio authorization expired. Sign in again.', 401);
  }
  async function finishIdentity(owner, email, session, state, proof, code) {
    const transaction = await consume('identity', owner, session, state, proof, code);
    const result = await request('/services/oauth/token', { body: { code, redirect_uri: config.identityCallback, code_verifier: transaction.verifier } });
    const user = result.user, normalized = email.trim().toLowerCase(), seconds = Number(result.sso_expires_in), studioSeconds = Number(result.studio_expires_in);
    if (!user || user.emailVerified !== true || user.provider !== 'email' || typeof user.email !== 'string' || user.email.trim().toLowerCase() !== transaction.email || transaction.email !== normalized || typeof user.sub !== 'string' || !user.sub || user.sub.length > 512 || typeof result.sso_receipt !== 'string' || !result.sso_receipt || !Number.isFinite(seconds) || seconds <= 0 || seconds > 604800 || !/^[A-Za-z0-9_-]{43}$/.test(result.studio_session || '') || !Number.isFinite(studioSeconds) || studioSeconds <= 0 || studioSeconds > 43200) throw fault('Studio sign-in must match your verified NeoCohMetrix email.', 403);
    const identity = { owner, email: normalized, subject: user.sub, receipt: result.sso_receipt, handle: result.studio_session, expires: now() + Math.min(seconds, studioSeconds) * 1000 };
    await inspectIdentity(identity);
    await mutate(key('owners', owner), old => {
      if (old && (old.subject !== identity.subject || old.issuer !== config.origin)) throw fault('Studio account identity changed. Explicit account linking is required.', 403);
      return { issuer: config.origin, subject: identity.subject };
    });
    await mutate(key('identities', session), old => { if (old && (old.owner !== owner || old.subject !== identity.subject)) throw fault('Studio account identity changed.', 403); return { owner, subject: identity.subject, sealed: seal(session, identity) }; });
  }
  async function begin(owner, session, capability, email) {
    if (capability && !capabilities.includes(capability)) throw fault('Unsupported AI capacity.', 400);
    if (!config.configured) throw fault('The administrator must complete this app’s Studio AI registration.', 503);
    const binding = await read(key('identities', session));
    if (!binding || binding.owner !== owner) return { requiresIdentity: true };
    const identity = unseal(session, binding.sealed);
    if (identity.owner !== owner || identity.email !== email?.trim().toLowerCase()) throw fault('Studio sign-in must match your NeoCohMetrix account.', 403);
    try { await inspectIdentity(identity); } catch (error) { if (error.status === 401) return { requiresIdentity: true }; throw error; }
    const state = crypto.randomBytes(32).toString('base64url'), verifier = crypto.randomBytes(32).toString('base64url');
    const expectedRevision = (await read(key('grants', owner)))?.revision || 0;
    await mutate(key('pending', state), old => {
      if (old) throw fault('Please start setup again.');
      return { kind: 'ai', owner, session: hash(session), subject: identity.subject, expectedRevision, expires: now() + 600000, used: false, sealed: seal(state, verifier) };
    });
    const handoff = await request('/services/sso/start', { body: { state, redirect_uri: config.callback, code_challenge: crypto.createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256', receipt: identity.receipt, expected_email: identity.email, intended_uses: capabilities } });
    return { state, handoff };
  }
  async function finish(owner, session, state, proof, code) {
    const { verifier, expectedRevision, subject } = await consume('ai', owner, session, state, proof, code);
    const binding = await read(key('identities', session));
    if (!binding || binding.owner !== owner || binding.subject !== subject) throw fault('Studio identity changed during setup.', 403);
    await inspectIdentity(unseal(session, binding.sealed));
    const tokens = await request('/oauth/token', { body: { grant_type: 'authorization_code', code, redirect_uri: config.callback, code_verifier: verifier } });
    if (!tokens?.access_token || !tokens.refresh_token || !Number.isFinite(tokens.expires_in) || tokens.expires_in <= 0) throw fault('AI authorization was incomplete. Reconnect.');
    await mutate(key('grants', owner), current => {
      if ((current?.revision || 0) !== expectedRevision) throw fault('AI authorization changed during setup. Start again.');
      return { sealed: seal(owner, tokens), expires: now() + tokens.expires_in * 1000, refreshing: false, revision: expectedRevision + 1 };
    });
  }
  async function access(owner) {
    let record = await read(key('grants', owner));
    if (!record?.sealed || record.refreshing) throw fault('Connect your AI account before choosing app models.');
    if (record.expires > now() + 30000) return unseal(owner, record.sealed).access_token;
    const lease = crypto.randomUUID(); let tokens;
    await mutate(key('grants', owner), current => {
      if (!current?.sealed || current.refreshing) throw fault('AI authorization is refreshing or needs reconnection.');
      tokens = unseal(owner, current.sealed);
      return { ...current, refreshing: lease };
    });
    // A failed or interrupted rotation stays uncertain. Never replay a refresh.
    const next = await request('/oauth/token', { body: { grant_type: 'refresh_token', refresh_token: tokens.refresh_token } });
    if (!next.access_token || !next.refresh_token || !(next.expires_in > 0)) throw fault('Reconnect your AI account.');
    await mutate(key('grants', owner), current => {
      if (current?.refreshing !== lease) throw fault('AI authorization changed. Reconnect.');
      return { sealed: seal(owner, next), expires: now() + next.expires_in * 1000, refreshing: false, revision: current.revision };
    });
    return next.access_token;
  }
  function publicConfiguration(document) {
    if (!document || document.schemaVersion !== '2.0.0' || document.scope?.kind !== 'application' || document.scope.appId !== config.clientId || (!Number.isSafeInteger(document.revision) || document.revision < 0) || !Array.isArray(document.connections) || !document.capacities || Array.isArray(document.capacities) || typeof document.capacities !== 'object') throw fault('The app AI configuration contract is unavailable.', 502);
    if (document.connections.some(connection => !connection || typeof connection.id !== 'string' || typeof connection.capability !== 'string')) throw fault('Invalid connection inventory.', 502);
    const connections = document.connections.map(connection => Object.fromEntries(['id', 'capability', 'source', 'label', 'provider', 'model'].map(name => [name, connection[name]])));
    const capacities = {};
    for (const [kind, selection] of Object.entries(document.capacities)) {
      if (!['text','speech','transcription','image','video','realtime','embeddings'].includes(kind)) throw fault('Unsupported capacity document.', 502);
      if (!selection || !Array.isArray(selection.connectionIds) || !Array.isArray(selection.fallbackConnectionIds) || !selection.connectionIds.every(id => typeof id === 'string') || !selection.fallbackConnectionIds.every(id => typeof id === 'string') || typeof selection.defaultConnectionId !== 'string') throw fault('Invalid capacity selection.', 502);
      capacities[kind] = { connectionIds: selection.connectionIds, defaultConnectionId: selection.defaultConnectionId, fallbackConnectionIds: selection.fallbackConnectionIds, fallbackMode: 'manual' };
    }
    return { schemaVersion: '2.0.0', revision: document.revision, scope: { kind: 'application', appId: config.clientId }, connections, capacities };
  }
  async function settings(owner) {
    const record = config.configured && await read(key('grants', owner));
    if (!record?.sealed) return { configured: config.configured, linked: false, providers: [], defaults: {}, message: config.configured ? 'Connect your AI account to choose separate Chat and Voice models.' : 'The administrator must configure this app’s Studio registration and encrypted token storage.' };
    const token = await access(owner), document = publicConfiguration(await request('/v2/capacities', { token }));
    const defaults = Object.fromEntries(capabilities.map(kind => [kind, document.capacities[kind]?.defaultConnectionId || '']));
    return { configured: true, linked: true, capacityConfiguration: document, defaults, selectedProviderId: defaults.text,
      providers: document.connections.filter(connection => capabilities.includes(connection.capability)).map(connection => ({ id: connection.id, name: connection.label, model: connection.model, provider: connection.provider, capability: connection.capability, source: connection.source, available: true })) };
  }
  async function save(owner, input) {
    const current = await settings(owner);
    if (!current.linked) throw fault('Connect your AI account first.');
    const value = publicConfiguration(input), expected = current.capacityConfiguration;
    if (value.revision !== expected.revision || JSON.stringify(value.connections) !== JSON.stringify(expected.connections)) throw fault('AI choices changed. Refresh before saving.');
    for (const kind of Object.keys(expected.capacities).concat(Object.keys(value.capacities))) {
      if (!capabilities.includes(kind) && JSON.stringify(expected.capacities[kind]) !== JSON.stringify(value.capacities[kind])) throw fault('This app cannot change that AI capacity.', 403);
    }
    for (const [kind, selection] of Object.entries(value.capacities)) {
      if (!Array.isArray(selection.connectionIds) || !Array.isArray(selection.fallbackConnectionIds) || selection.connectionIds.some(id => !value.connections.some(connection => connection.id === id && connection.capability === kind)) || selection.defaultConnectionId && !selection.connectionIds.includes(selection.defaultConnectionId) || selection.fallbackConnectionIds.some(id => id === selection.defaultConnectionId || !selection.connectionIds.includes(id))) throw fault('Choose authorized connections of the same capacity.', 403);
    }
    await request('/v2/capacities', { token: await access(owner), method: 'PUT', body: value });
    return settings(owner);
  }
  async function hasGrant(owner) { return config.configured && !!(await read(key('grants',owner)))?.sealed; }
  async function dispatch(owner, kind, payload) {
    if (!capabilities.includes(kind)) throw fault('Unsupported app AI capacity.', 400);
    const current = await settings(owner);
    if (!current.linked) return null;
    const connection = current.defaults[kind];
    if (!connection) throw fault('Choose this AI capacity in Profile & AI.', 409);
    const requestId = new Date(now()).toISOString().slice(0, 7) + '_' + crypto.randomUUID();
    // Persist the operation ID before any provider dispatch. Store metadata only.
    await mutate(key('operations', owner), old => {
      const operations = (old?.operations || []).filter(o => !['completed','rejected'].includes(o.state)).concat((old?.operations || []).filter(o => ['completed','rejected'].includes(o.state)).slice(-25));
      if (operations.length >= 1000) throw fault('AI operations need reconciliation before continuing.', 429);
      return { operations: [...operations, { requestId, capability: kind, state: 'pending', startedAt: new Date(now()).toISOString() }] };
    });
    let result;
    try {
      result = await request(kind === 'text' ? '/v1/chat/completions' : '/v1/execute', {
        token: await access(owner), body: { ...payload, ...(kind === 'text' ? {} : {capability: kind}), connection, requestId }
      });
    } catch (error) {
      try { await mutate(key('operations', owner), old => ({ ...old, operations: old.operations.map(o => o.requestId === requestId ? {...o,state:'uncertain'} : o) })); } catch {}
      error.requestId = requestId; throw error;
    }
    await mutate(key('operations', owner), old => ({ ...old, operations: old.operations.map(o => o.requestId === requestId ? {...o,state:result.state || 'completed'} : o) }));
    return result;
  }
  const executeText=(owner,messages,maxTokens)=>dispatch(owner,'text',{messages,...(maxTokens===undefined?{}:{maxTokens})});
  async function disconnect(owner) { await mutate(key('grants', owner), current => ({ disconnected: true, revision: (current?.revision || 0) + 1 })); }
  return { beginIdentity, finishIdentity, begin, finish, settings, save, disconnect, executeText, hasGrant, proxy:request };
}
function fromEnvironment(env = process.env) {
  const origin = env.GENAI_ORIGIN || env.OAUTH_BASE_URL || env.OAUTH_GATEWAY_URL || 'https://oauth.skoonline.org';
  const appUrl = env.APP_URL || env.PUBLIC_BASE_URL || 'https://neocohmetrix.skoonline.org';
  let callback = env.GENAI_CALLBACK_URL || '';
  try { callback ||= new URL('/api/studio/ai/callback', appUrl).href; } catch {}
  let identityCallback = ''; try { identityCallback = new URL('/api/studio/oauth/callback', appUrl).href; } catch {}
  const clientId = env.PROXY_CLIENT_ID || env.SKO_CLIENT_ID || '', clientSecret = env.PROXY_CLIENT_SECRET || env.SKO_CLIENT_SECRET || '', encryptionKey = env.GENAI_TOKEN_ENCRYPTION_KEY || '';
  let configured = false;
  try { const gateway = new URL(origin), app = new URL(appUrl), target = new URL(callback); configured = gateway.protocol === 'https:' && gateway.pathname === '/' && !gateway.search && !gateway.hash && !gateway.username && !gateway.password && app.protocol === 'https:' && !app.username && !app.password && !target.username && !target.password && target.origin === app.origin && target.pathname === '/api/studio/ai/callback' && !target.search && !target.hash && !!clientId && !!clientSecret && /^[a-f\d]{64}$/i.test(encryptionKey); } catch {}
  return { origin: origin.replace(/\/$/, ''), appUrl: appUrl.replace(/\/$/, ''), callback, identityCallback, clientId, clientSecret, encryptionKey, configured };
}
module.exports = { createStudioAI, fromEnvironment, capabilities };
