'use strict';
const crypto = require('node:crypto');
const hash = value => crypto.createHash('sha256').update(value).digest('hex');
function createBindings({ key, read, mutate, now = Date.now }) {
  function seal(session, token) {
    const iv = crypto.randomBytes(12), cipher = crypto.createCipheriv('aes-256-gcm', Buffer.from(key, 'hex'), iv); cipher.setAAD(Buffer.from(session));
    return { iv: iv.toString('base64'), body: Buffer.concat([cipher.update(token), cipher.final()]).toString('base64'), tag: cipher.getAuthTag().toString('base64') };
  }
  function open(session, value) {
    const cipher = crypto.createDecipheriv('aes-256-gcm', Buffer.from(key, 'hex'), Buffer.from(value.iv, 'base64')); cipher.setAAD(Buffer.from(session)); cipher.setAuthTag(Buffer.from(value.tag, 'base64'));
    return Buffer.concat([cipher.update(Buffer.from(value.body, 'base64')), cipher.final()]).toString();
  }
  return {
    async create(owner, email, bearer) {
      if (!/^[a-f\d]{64}$/i.test(key || '') || typeof bearer !== 'string' || !bearer || bearer.length > 16384) throw Error('Studio encrypted session storage is not configured.');
      const session = crypto.randomBytes(32).toString('base64url');
      await mutate('bindings/' + hash(session), old => { if (old) throw Error('Session collision.'); return { owner, email, expires: now() + 3600000, sealed: seal(session, bearer) }; });
      return session;
    },
    async resolve(session) {
      if (typeof session !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(session)) throw Error('Start Studio setup again.');
      const record = await read('bindings/' + hash(session));
      if (!record?.sealed || record.expires <= now()) throw Error('Studio setup expired.');
      return { owner: record.owner, email: record.email, bearer: open(session, record.sealed) };
    },
    async revoke(session) {
      if (typeof session !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(session)) return;
      await mutate('bindings/' + hash(session), old => old ? { owner: old.owner, email: old.email, expires: 0, sealed: null } : null);
    }
  };
}
module.exports = { createBindings };
