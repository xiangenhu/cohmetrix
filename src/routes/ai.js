'use strict';
const express = require('express');
const crypto = require('node:crypto');
const ai = require('../services/personalAI');
const { getStore } = require('../services/aiStore');
const { requireAuth } = require('../services/auth');
const router = express.Router();
const hash = value => crypto.createHash('sha256').update(value).digest('hex');
const wrap = fn => (req, res) => Promise.resolve(fn(req, res)).catch(() => {
  const message = 'AI setup could not complete. Check the app registration, encryption key, storage permissions and consent, then reconnect.';
  if (req.path === '/callback') return res.status(502).type('html').send('<p id="sko-link-result" data-result="failed">' + message + '</p>');
  return res.status(502).json({ error: message });
});
function sameOrigin(req, res, next) {
  if (req.headers.origin !== new URL(process.env.GENAI_CALLBACK_URL || 'https://invalid.example/api/ai/callback').origin) return res.status(403).json({ error: 'Open AI settings from this app.' });
  next();
}
router.get('/callback', wrap(async (req, res) => {
  const state = String(req.query.state || '');
  const cookie = (req.headers.cookie || '').split(';').map(x => x.trim()).find(x => x.startsWith('ncm_ai_state='))?.slice(13);
  if (!state || cookie !== state) return res.status(403).send('AI setup state did not match. Reopen Your AI.');
  const pending = await getStore().consume('pending-ai', hash(state));
  res.clearCookie('ncm_ai_state', { path: '/api/ai', secure: true, httpOnly: true, sameSite: 'lax' });
  if (!pending || pending.expires < Date.now()) return res.status(403).send('AI setup expired. Reopen Your AI.');
  if (req.query.error) return res.type('html').send('<p id="sko-link-result" data-result="cancelled">AI setup cancelled. Close this panel.</p>');
  // Revalidate initiating app session before storing a credential handoff.
  const { verifyToken } = require('../services/auth');
  const user = await verifyToken(pending.token);
  if (!user || ai.ownerOf(user) !== pending.owner) return res.status(403).send('Sign in again before connecting AI.');
  const tokens = await ai.client().exchange({ code: String(req.query.code || ''), redirectUri: ai.settings().callback, verifier: pending.verifier });
  const record = ai.validate(await ai.client().exportConnection(tokens.access_token), ai.settings().clientId);
  // SSO start already bound the gateway identity to the verified app user.
  await getStore().put(pending.owner, 'configuration', record, false, pending.generation);
  res.set('Referrer-Policy', 'no-referrer');
  res.type('html').send('<p id="sko-link-result" data-result="connected">Your AI is connected. You can close this panel.</p>');
}));
router.use(requireAuth);
router.get('/status', wrap(async (req, res) => {
  let configured = false;
  try { ai.settings(); configured = ai.enabled(); } catch {}
  const record = configured ? await getStore().get(ai.ownerOf(req.user), 'configuration') : null;
  const selected = ai.summary(record?.connection ? record : null);
  res.json({ configured, linked: !!selected, providers: selected ? [selected] : [], selectedProviderId: selected?.id || null, message: configured ? 'Your selected personal AI is billed by its provider. Reconnect to change or refresh settings.' : 'The administrator must enable GenAI and configure this app’s SKO registration and encrypted storage.' });
}));
router.post('/connect', sameOrigin, wrap(async (req, res) => {
  if (!ai.enabled()) return res.status(503).json({ error: 'GenAI setup is not enabled by the administrator.' });
  const options = ai.settings();
  const link = ai.client().link(options.callback, { intendedUses: ['text'] });
  const query = new URL(link.url).searchParams;
  const owner = ai.ownerOf(req.user);
  let proof = { email_token: req.gatewayToken };
  if (req.gatewayToken.startsWith('ncm_')) {
    const session = await getStore().get('sessions', hash(req.gatewayToken));
    if (!session?.receipt) throw Error('Sign in again.');
    proof = { receipt: session.receipt };
  }
  const result = await ai.client().request('/services/sso/start', { method: 'POST', headers: { Authorization: 'Basic ' + Buffer.from(options.clientId + ':' + options.clientSecret).toString('base64') }, body: { ...proof, expected_email: owner, redirect_uri: options.callback, state: link.state, code_challenge: query.get('code_challenge'), code_challenge_method: 'S256', intended_uses: ['text'], credential_storage: 'application' } });
  const generation = await getStore().generation(owner, 'configuration');
  await getStore().put('pending-ai', hash(link.state), { generation, owner, token: req.gatewayToken, verifier: link.verifier, expires: Date.now() + 10 * 60000 }, true);
  res.cookie('ncm_ai_state', link.state, { httpOnly: true, secure: true, sameSite: 'lax', path: '/api/ai', maxAge: 10 * 60000 });
  res.json(result);
}));
router.delete('/connection', sameOrigin, wrap(async (req, res) => {
  await getStore().put(ai.ownerOf(req.user), 'configuration', { disconnected: true });
  res.json({ disconnected: true });
}));
module.exports = router;
