'use strict';
const crypto = require('node:crypto');
const config = require('../config');

// No memory fallback: credentials and operation receipts require durable storage.
class AIStore {
  constructor({ key, bucket }) {
    if (!/^[a-f\d]{64}$/i.test(key || '')) throw Error('Set GENAI_TOKEN_ENCRYPTION_KEY to 64 hex characters.');
    this.key = Buffer.from(key, 'hex');
    this.bucket = bucket;
  }
  file(owner, name) {
    const hash = crypto.createHash('sha256').update(owner).digest('hex');
    return this.bucket.file(`personal-ai/v1/${hash}/${name}.json`);
  }
  seal(owner, name, value) {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', this.key, iv);
    cipher.setAAD(Buffer.from(owner + ':' + name));
    const data = Buffer.concat([cipher.update(JSON.stringify(value)), cipher.final()]);
    return JSON.stringify({ iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: data.toString('base64') });
  }
  open(owner, name, payload) {
    const value = JSON.parse(payload);
    const cipher = crypto.createDecipheriv('aes-256-gcm', this.key, Buffer.from(value.iv, 'base64'));
    cipher.setAAD(Buffer.from(owner + ':' + name));
    cipher.setAuthTag(Buffer.from(value.tag, 'base64'));
    return JSON.parse(Buffer.concat([cipher.update(Buffer.from(value.data, 'base64')), cipher.final()]).toString());
  }
  async put(owner, name, value, create = false, generation) {
    await this.file(owner, name).save(this.seal(owner, name, value), { resumable: false, contentType: 'application/json', ...(generation !== undefined || create ? { preconditionOpts: { ifGenerationMatch: generation ?? 0 } } : {}) });
  }
  async generation(owner, name) {
    try { const [metadata] = await this.file(owner, name).getMetadata(); return metadata.generation; }
    catch (error) { if (error.code === 404) return 0; throw error; }
  }
  async get(owner, name) {
    try { const [data] = await this.file(owner, name).download(); return this.open(owner, name, data.toString()); }
    catch (error) { if (error.code === 404) return null; throw error; }
  }
  async generation(owner, name) {
    try { const [metadata] = await this.file(owner, name).getMetadata(); return metadata.generation; }
    catch (error) { if (error.code === 404) return 0; throw error; }
  }
  async remove(owner, name) {
    try { await this.file(owner, name).delete(); } catch (error) { if (error.code !== 404) throw error; }
  }
  async consume(owner, name) {
    const file = this.file(owner, name);
    try {
      const [metadata] = await file.getMetadata();
      const [data] = await file.download();
      await file.delete({ ifGenerationMatch: metadata.generation });
      return this.open(owner, name, data.toString());
    } catch (error) { if ([404, 412].includes(error.code)) return null; throw error; }
  }
}
let store;
function getStore() {
  if (!store) {
    const { Storage } = require('@google-cloud/storage');
    const storage = new Storage({ ...(config.gcs.projectId ? { projectId: config.gcs.projectId } : {}), ...(config.gcs.keyFile ? { keyFilename: config.gcs.keyFile } : {}) });
    store = new AIStore({ key: process.env.GENAI_TOKEN_ENCRYPTION_KEY, bucket: storage.bucket(process.env.GENAI_GCS_BUCKET || config.gcs.bucketName) });
  }
  return store;
}
module.exports = { AIStore, getStore };
