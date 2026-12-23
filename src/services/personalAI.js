'use strict';
const crypto = require('node:crypto');
const config = require('../config');
const context = require('./aiContext');
const { getStore } = require('./aiStore');
const { GenAIClient } = require('../vendor/sko/genai-client');
const { directComplete, createProviderFetch } = require('../vendor/sko/direct-execution');
const enabled = () => process.env.GENAI_ENABLED === 'true';
const ownerOf = user => {
  const email = user?.email || user?.user?.email;
  if (typeof email !== 'string' || !email) throw Error('Sign in before configuring AI.');
  return email.toLowerCase();
};
function settings(forLogin = false) {
  const origin = process.env.GENAI_ORIGIN || config.oauth.gatewayUrl;
  const clientId = process.env.PROXY_CLIENT_ID;
  const clientSecret = process.env.PROXY_CLIENT_SECRET;
  const callback = process.env.GENAI_CALLBACK_URL;
  if ((!forLogin && !enabled()) || !clientId || !clientSecret || !callback || !/^[a-f\d]{64}$/i.test(process.env.GENAI_TOKEN_ENCRYPTION_KEY || '')) throw Error('Personal AI setup requires administrator configuration.');
  const url = new URL(process.env.GENAI_CALLBACK_URL || '');
  if (url.protocol !== 'https:' || url.search || url.hash || url.username || url.password) throw Error('Register an exact HTTPS GENAI_CALLBACK_URL.');
  return { origin, clientId, clientSecret, callback: url.href };
}
const client = (forLogin = false) => new GenAIClient(settings(forLogin));
function summary(record) {
  return record ? { id: record.connection.id, name: record.connection.provider, provider: record.connection.provider, model: record.connection.model, capability: 'text' } : null;
}
function validate(record, clientId) {
  if (record?.appId !== clientId || record.execution !== 'direct' || record.credentialStorage !== 'application' || record.expiresAt !== null || !record.connection?.apiKey || (record.connection.capability || 'text') !== 'text' || record.connection.id?.startsWith('hosted:')) throw Error('A consenting personal text connection is required.');
  const endpoint = new URL(record.connection.endpoint);
  if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password || endpoint.search || endpoint.hash) throw Error('An HTTPS provider endpoint is required.');
  createProviderFetch(record.connection.endpoint); // DNS and public-address checks also run at socket lookup.
  return record;
}
const admission = new (require('./aiConcurrency'))();
const creditRefusal = () => Object.assign(Error('This AI connection has insufficient credit. Choose another connection in Profile & AI or replenish your provider balance.'), { code: 'provider_credit_exhausted', status: 402, retryable: false });
async function generate(prompt, opts = {}) {
  const local = context.getStore();
  const owner = local?.owner;
  if (local?.creditRefused) throw creditRefusal();
  if (!owner) throw Error('Sign in and connect Your AI before generating.');
  const { clientId } = settings();
  const store = getStore();
  let record = await store.get(owner, 'configuration');
  if (!record?.connection) throw Error('Connect Your AI to choose a personal provider and model.');
  validate(record, clientId);
  const configured = Number(process.env.GENAI_MAX_INFLIGHT || 8);
  const limit = Number.isInteger(configured) && configured >= 1 && configured <= 16 ? configured : 8;
  const release = await admission.acquire(owner, limit);
  const id = crypto.randomUUID();
  let receipt = { id, owner, model: record.connection.model, provider: record.connection.provider, timestamp: new Date().toISOString(), state: 'uncertain', usage: null };
  try {
    if (local.creditRefused) throw creditRefusal();
    record = await store.get(owner, 'configuration');
    validate(record, clientId);
    if (local.creditRefused) throw creditRefusal();
    receipt = { ...receipt, model: record.connection.model, provider: record.connection.provider };
    // Persist before dispatch. A process interruption leaves an uncertain receipt.
    await store.put(owner, 'operations/' + id, receipt, true);
    const requested = opts.maxTokens ?? config.llm.maxTokens;
    const ceiling = record.connection.maxTokens;
    const maxTokens = ceiling ? Math.min(requested, ceiling) : requested;
    if (local.creditRefused) throw creditRefusal();
    const result = await directComplete(record, { maxTokens, messages: [
      { role: 'system', content: opts.systemPrompt || 'You are an expert NLP analyst. Return only valid JSON unless instructed otherwise.' },
      { role: 'user', content: prompt },
    ] }, opts.onChunk, createProviderFetch(record.connection.endpoint));
    await store.put(owner, 'operations/' + id, { ...receipt, state: result.state, usage: result.usage, finishedAt: new Date().toISOString() });
    return { ...result, provider: record.connection.provider, model: record.connection.model, requestId: id };
  } catch (error) {
    // The SDK emits this exact typed, sanitized refusal; a generic 429/402 or
    // uncertain transport failure remains distinct. Do not replay an exhausted
    // provider within this analysis context, including queued layer calls.
    if (error?.code === 'provider_credit_exhausted' && error.status === 402 && error.retryable === false) {
      local.creditRefused = true;
      throw creditRefusal();
    }
    // Do not log provider errors or automatically retry ambiguous paid requests.
    throw Error('Your AI request could not complete or be recorded. No automatic retry was attempted. Check Your AI settings before trying again.');
  } finally {
    release();
  }
}
module.exports = { enabled, ownerOf, settings, client, summary, validate, generate };
