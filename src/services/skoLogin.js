'use strict';
const crypto = require('node:crypto');
const ai = require('./personalAI');
const { getStore } = require('./aiStore');
const hash = value => crypto.createHash('sha256').update(value).digest('hex');
const configured = () => !!(process.env.PROXY_CLIENT_ID || process.env.PROXY_CLIENT_SECRET);
const callback = () => new URL('/api/auth/oauth/callback', ai.settings(true).callback).href;
async function createSession(profile, receipt, receiptLifetime = 300) {
  const token='ncm_'+crypto.randomBytes(32).toString('base64url');
  await getStore().put('sessions',hash(token),{user:{user:profile},...(receipt?{receipt,receiptExpiresAt:Date.now()+Math.max(0,Number(receiptLifetime)||300)*1000}:{}),expires:Date.now()+12*3600000},true);
  return token;
}
async function start(req, res) {
  const loginMethod = req.query?.method || 'google';
  if (!['google','email'].includes(loginMethod)) throw Error('Unsupported sign-in method.');
  const state = crypto.randomBytes(32).toString('base64url');
  const verifier = crypto.randomBytes(32).toString('base64url');
  const options = ai.settings(true);
  const result = await ai.client(true).request('/services/oauth/start', { method: 'POST', headers: { Authorization: 'Basic ' + Buffer.from(options.clientId + ':' + options.clientSecret).toString('base64') }, body: { accepts_wechat_subject:true,login_method: loginMethod, redirect_uri: callback(), state, code_challenge: crypto.createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256' } });
  const url = new URL(result.url);
  if (url.origin !== new URL(options.origin).origin) throw Error('Invalid sign-in origin.');
  await getStore().put('pending-login', hash(state), { verifier, loginMethod, expires: Date.now() + 10 * 60000 }, true);
  res.cookie('ncm_login_state', state, { httpOnly: true, secure: true, sameSite: 'lax', path: '/api/auth', maxAge: 10 * 60000 });
  res.redirect(url.href);
}
async function finish(req, res) {
  const state = req.query.state;
  if(typeof state!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(state)||typeof req.query.code!=='string'||!req.query.code||req.query.code.length>4096)return res.status(403).send('Restart sign-in in this application.');
  const cookie = (req.headers.cookie || '').split(';').map(x => x.trim()).find(x => x.startsWith('ncm_login_state='))?.slice(16);
  if (!state || state !== cookie) return res.status(403).send('Sign-in state did not match. Start again.');
  const pending = await getStore().consume('pending-login', hash(state));
  res.clearCookie('ncm_login_state', { path: '/api/auth', secure: true, httpOnly: true, sameSite: 'lax' });
  if (!pending || pending.expires < Date.now()) return res.status(403).send('Sign-in expired. Start again.');
  const options = ai.settings(true);
  const result = await ai.client(true).request('/services/oauth/token', { method: 'POST', headers: { Authorization: 'Basic ' + Buffer.from(options.clientId + ':' + options.clientSecret).toString('base64') }, body: { code: String(req.query.code || ''), redirect_uri: callback(), code_verifier: pending.verifier } });
  const wxKey = studioWechatKey(result.user);
  if (wxKey) result.user.email = wxKey;
  if (!result.user?.email || !result.user?.sub || (wxKey ? pending.loginMethod!=='email' : result.user.emailVerified !== true || result.user.provider !== (pending.loginMethod || 'google')) || !result.sso_receipt) throw Error('Verified sign-in identity is missing.');
  const token = await createSession(result.user,result.sso_receipt,result.sso_expires_in);
  res.set('Referrer-Policy', 'no-referrer');
  res.redirect('/app.html#auth_token=' + token);
}
module.exports = { start, finish, hash, configured, createSession };


// Only call with the server's authenticated Studio OAuth token response.
// Existing records need a case-insensitive lookup key. This reserved key
// cannot receive mail or establish mailbox ownership or a privileged role.
function studioWechatKey(user) {
  if (user?.provider !== 'wechat') {
    if (typeof user?.email === 'string' && user.email.trim().toLowerCase().endsWith('@wechat.invalid')) throw Error('Reserved Studio identity');
    return null;
  }
  if (user.authenticationMethod !== 'wechat' || user.appOrigin !== 'https://neocohmetrix.skoonline.org' ||
      user.emailVerified !== false || user.email != null || user.id !== user.sub ||
      typeof user.sub !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(user.sub) ||
      Buffer.from(user.sub, 'base64url').toString('base64url') !== user.sub)
    throw Error('Invalid Studio WeChat identity');
  return 'wx-' + Buffer.from(user.sub, 'base64url').subarray(0, 24).toString('hex') + '@wechat.invalid';
}
