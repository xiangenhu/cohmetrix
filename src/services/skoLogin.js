'use strict';
const crypto = require('node:crypto');
const ai = require('./personalAI');
const { getStore } = require('./aiStore');
const hash = value => crypto.createHash('sha256').update(value).digest('hex');
const callback = () => new URL('/api/auth/oauth/callback', ai.settings().callback).href;
async function start(req, res) {
  const state = crypto.randomBytes(32).toString('base64url');
  const verifier = crypto.randomBytes(32).toString('base64url');
  const options = ai.settings();
  const result = await ai.client().request('/services/oauth/start', { method: 'POST', headers: { Authorization: 'Basic ' + Buffer.from(options.clientId + ':' + options.clientSecret).toString('base64') }, body: { redirect_uri: callback(), state, code_challenge: crypto.createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256' } });
  const url = new URL(result.url);
  if (url.origin !== new URL(options.origin).origin) throw Error('Invalid sign-in origin.');
  await getStore().put('pending-login', hash(state), { verifier, expires: Date.now() + 10 * 60000 }, true);
  res.cookie('ncm_login_state', state, { httpOnly: true, secure: true, sameSite: 'lax', path: '/api/auth', maxAge: 10 * 60000 });
  res.redirect(url.href);
}
async function finish(req, res) {
  const state = String(req.query.state || '');
  const cookie = (req.headers.cookie || '').split(';').map(x => x.trim()).find(x => x.startsWith('ncm_login_state='))?.slice(16);
  if (!state || state !== cookie) return res.status(403).send('Sign-in state did not match. Start again.');
  const pending = await getStore().consume('pending-login', hash(state));
  res.clearCookie('ncm_login_state', { path: '/api/auth', secure: true, httpOnly: true, sameSite: 'lax' });
  if (!pending || pending.expires < Date.now()) return res.status(403).send('Sign-in expired. Start again.');
  const options = ai.settings();
  const result = await ai.client().request('/services/oauth/token', { method: 'POST', headers: { Authorization: 'Basic ' + Buffer.from(options.clientId + ':' + options.clientSecret).toString('base64') }, body: { code: String(req.query.code || ''), redirect_uri: callback(), code_verifier: pending.verifier } });
  if (!result.user?.email || !result.user?.sub || result.user.emailVerified !== true || !result.sso_receipt) throw Error('Verified sign-in identity is missing.');
  const token = 'ncm_' + crypto.randomBytes(32).toString('base64url');
  await getStore().put('sessions', hash(token), { user: { user: result.user }, receipt: result.sso_receipt, expires: Date.now() + 12 * 3600000 }, true);
  res.set('Referrer-Policy', 'no-referrer');
  res.redirect('/app.html#auth_token=' + token);
}
module.exports = { start, finish, hash };
