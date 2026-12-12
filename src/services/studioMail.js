'use strict';
const { randomUUID } = require('node:crypto');
function mailConfiguration(env = process.env) {
  const origin = (env.GENAI_ORIGIN || env.OAUTH_BASE_URL || env.OAUTH_GATEWAY_URL || 'https://oauth.skoonline.org').replace(/\/$/, '');
  const clientId = env.PROXY_CLIENT_ID || env.SKO_CLIENT_ID || '', clientSecret = env.PROXY_CLIENT_SECRET || env.SKO_CLIENT_SECRET || '';
  let configured = false;
  try { const url = new URL(origin); configured = url.protocol === 'https:' && url.pathname === '/' && !url.username && !url.password && !url.search && !url.hash && !!clientId && !!clientSecret; } catch {}
  return { origin, clientId, clientSecret, configured };
}
function createStudioMail({ config = mailConfiguration(), fetchImpl = fetch } = {}) {
  return {
    status: () => ({ configured: config.configured, message: config.configured ? 'Application email credentials are configured. Proxy SMTP permission and delivery still need verification.' : 'The administrator must register this app for Studio email and bind its server credentials.', deliveryVerified: false }),
    async send({ to, subject, text, requestId = randomUUID() }) {
      if (!config.configured) throw Error('Studio email registration is not configured.');
      if (typeof to !== 'string' || !/^[^\s<>@,;]+@[^\s<>@,;]+\.[^\s<>@,;]+$/.test(to) || typeof subject !== 'string' || !subject || subject.length > 200 || /[\r\n]/.test(subject) || typeof text !== 'string' || !text || text.length > 50000 || typeof requestId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(requestId)) throw Error('Invalid application email.');
      // One attempt only: the gateway deduplicates this request ID and marks
      // uncertain deliveries. Never automatically retry with a new ID.
      const response = await fetchImpl(config.origin + '/genai/services/smtp/send', { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(30000),
        headers: { 'Content-Type': 'application/json', Authorization: 'Basic ' + Buffer.from(config.clientId + ':' + config.clientSecret).toString('base64') },
        body: JSON.stringify({ to, subject, body: text, requestId }) });
      if (!response.ok) throw Error('Application email could not be confirmed. Do not automatically retry.');
      const result = await response.json(); if (result.success !== true) throw Error('Application email could not be confirmed.');
      return { success: true, requestId, ...(result.duplicate === true ? { duplicate: true } : {}) };
    }
  };
}
module.exports = { createStudioMail, mailConfiguration };
