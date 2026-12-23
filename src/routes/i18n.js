const express = require('express');
const crypto = require('crypto');
const { AsyncResource } = require('node:async_hooks');
const { LANGUAGE_NAMES } = require('../utils/language');
const { Storage } = require('@google-cloud/storage');
const config = require('../config');
const llm = require('../services/llm');

const router = express.Router();

// ─── GCS setup (mirrors storage.js pattern) ─────────────────────────────────

let storage = null;
let bucket = null;
const memoryStore = new Map();

function initStorage() {
  if (storage !== null) return;
  if (!config.gcs.projectId && !config.gcs.keyFile && !process.env.GOOGLE_APPLICATION_CREDENTIALS && !process.env.K_SERVICE) {
    console.log('[i18n] No GCS credentials configured, using in-memory store');
    storage = 'memory';
    return;
  }
  try {
    const opts = {};
    if (config.gcs.projectId) opts.projectId = config.gcs.projectId;
    if (config.gcs.keyFile) opts.keyFilename = config.gcs.keyFile;
    const gcs = new Storage(opts);
    bucket = gcs.bucket(config.gcs.bucketName);
    storage = gcs;
    console.log(`[i18n] Connected to GCS bucket: ${config.gcs.bucketName}`);
  } catch (err) {
    console.warn('[i18n] Failed to initialize GCS, using in-memory store:', err.message);
    storage = 'memory';
  }
}

// ─── Hash helper ─────────────────────────────────────────────────────────────

function generateHash(text) {
  return crypto.createHash('sha256')
    .update(text.trim()).digest('hex').substring(0, 16);
}

// ─── In-memory translation cache ─────────────────────────────────────────────

const translationCache = new Map(); // key: `${lang}:${hash}` => translatedText

// ─── Concurrency queue (max 3 concurrent LLM calls) ─────────────────────────

const MAX_CONCURRENT = 3;
let activeCalls = 0;
const queue = [];

function enqueue(fn) {
  return new Promise((resolve, reject) => {
    queue.push({ fn:AsyncResource.bind(fn), resolve, reject });
    processQueue();
  });
}

function processQueue() {
  while (activeCalls < MAX_CONCURRENT && queue.length > 0) {
    const { fn, resolve, reject } = queue.shift();
    activeCalls++;
    fn()
      .then(resolve)
      .catch(reject)
      .finally(() => {
        activeCalls--;
        processQueue();
      });
  }
}

// ─── GCS helpers for i18n files ──────────────────────────────────────────────

async function loadTranslations(lang) {
  initStorage();
  const filePath = `i18n/${lang}.json`;

  if (bucket) {
    const file = bucket.file(filePath);
    const [exists] = await file.exists();
    if (!exists) return {};
    const [contents] = await file.download();
    return JSON.parse(contents.toString());
  }

  // Memory fallback
  const data = memoryStore.get(`i18n:${lang}`);
  return data ? JSON.parse(data) : {};
}

async function saveTranslations(lang, entries) {
  initStorage();
  const filePath=`i18n/${lang}.json`;
  if(!bucket){
    const existing=JSON.parse(memoryStore.get(`i18n:${lang}`)||'{}');
    memoryStore.set(`i18n:${lang}`,JSON.stringify({...existing,...entries}));return;
  }
  const file=bucket.file(filePath);
  for(let attempt=0;attempt<4;attempt++){
    let existing={},generation=0;
    try{
      const [meta]=await file.getMetadata();generation=meta.generation;
      const [contents]=await bucket.file(filePath,{generation}).download();existing=JSON.parse(contents.toString());
    }catch(err){if(Number(err.code)!==404)throw err;generation=0;}
    try{
      await file.save(JSON.stringify({...existing,...entries}),{contentType:'application/json',preconditionOpts:{ifGenerationMatch:generation}});return;
    }catch(err){if(Number(err.code)!==412||attempt===3)throw err;}
  }
}

// ─── Supported languages ─────────────────────────────────────────────────────

const SUPPORTED_LANGUAGES = [
  ['zh','简体中文'],['zh-tw','繁體中文'],['ja','日本語'],['ko','한국어'],['vi','Tiếng Việt'],['th','ไทย'],['hi','हिन्दी'],['ar','العربية'],['es','Español'],['fr','Français'],['de','Deutsch'],['it','Italiano'],['pt','Português'],['ru','Русский'],
].map(([code,name])=>({code,name,rtl:code==='ar'}));
function normalizeLocale(raw) {
  const v=String(raw||'').trim().toLowerCase().replaceAll('_','-');
  if(/^zh-(hant|tw|hk|mo)(-|$)/.test(v))return 'zh-tw';
  if(v==='zh'||/^zh-(hans|cn|sg)(-|$)/.test(v))return 'zh';
  const base=v.split('-')[0];return base==='en'||SUPPORTED_LANGUAGES.some(o=>o.code===base)?base:null;
}

// ─── Routes ──────────────────────────────────────────────────────────────────

/**
 * GET /api/i18n/load?lang=zh — Load all translations for a language.
 */
router.get('/load', async (req, res) => {
  try {
    const lang=normalizeLocale(req.query.lang);
    if (!lang) {
      return res.status(400).json({ error: 'Missing "lang" query parameter.' });
    }
    const translations = await loadTranslations(lang);
    res.json({ translations });
  } catch (err) {
    console.error('[GET /api/i18n/load]', err);
    res.status(500).json({ error: 'Failed to load translations.' });
  }
});

/**
 * POST /api/i18n/translate — Translate a single text via LLM.
 */
router.post('/translate', async (req, res) => {
  try {
    const { text, hash } = req.body;
    const lang=normalizeLocale(req.body.lang);
    if (typeof text!=='string' || !text.trim() || text.length>4000 || !lang || (hash!==undefined&&(typeof hash!=='string'||! /^[a-zA-Z0-9_-]{1,100}$/.test(hash)))) {
      return res.status(400).json({ error: 'Missing "text" or "lang" in request body.' });
    }

    const textHash = generateHash(text); // historical marker aliases remain read-only; new writes are source-derived
    if(lang==='en')return res.json({hash:textHash,translation:text});
    const cacheKey = `${lang}:${textHash}`;

    // Check in-memory cache first
    if (translationCache.has(cacheKey)) {
      return res.json({ hash: textHash, translation: translationCache.get(cacheKey) });
    }

    const languageName = LANGUAGE_NAMES[lang] || lang;

    // Use concurrency queue to limit parallel LLM calls
    const translation = await enqueue(async () => {
      // Double-check cache after waiting in queue
      if (translationCache.has(cacheKey)) {
        return translationCache.get(cacheKey);
      }
      const persisted=await loadTranslations(lang);
      if(Object.hasOwn(persisted,textHash)&&typeof persisted[textHash]==='string')return persisted[textHash];

      const prompt = `Translate the following text to ${languageName}. Return ONLY the translated text, no explanations.\n\n${text}`;
      const result = await llm.complete(prompt, { maxTokens: 1024, systemPrompt:'You are a UI translator. Return only the requested translation.', language:lang });
      const value=String(result||'').trim();if(!value)throw Error('Empty translation');return value;
    });

    // Cache the result
    translationCache.set(cacheKey, translation);

    res.json({ hash: textHash, translation });
  } catch (err) {
    if(Number(err?.status||err?.statusCode)===402)return res.status(402).json({error:'Translation credit unavailable',code:'guest_credit_exhausted'});
    res.status(503).json({ error: 'Failed to translate text.' });
  }
});

/**
 * POST /api/i18n/batch-save — Merge and save translation entries to GCS.
 */
router.post('/batch-save', async (req, res) => {
  try {
    const lang=normalizeLocale(req.body.lang);
    const { entries }=req.body;
    if (!lang || lang==='en' || !entries || typeof entries!=='object' || Array.isArray(entries) || Object.keys(entries).length>100) {
      return res.status(400).json({ error: 'Missing "lang" or "entries" in request body.' });
    }

    // Load existing translations, merge, and save
    const verified=Object.fromEntries(Object.entries(entries).filter(([hash,value])=>typeof value==='string'&&translationCache.get(lang+':'+hash)===value));
    if(Object.keys(verified).length!==Object.keys(entries).length)return res.status(400).json({error:'Only server-generated translations may be persisted'});
    await saveTranslations(lang,verified);

    const count = Object.keys(entries).length;
    res.json({ saved: count });
  } catch (err) {
    console.error('[POST /api/i18n/batch-save]', err);
    res.status(500).json({ error: 'Failed to save translations.' });
  }
});

/**
 * GET /api/i18n/languages — Return supported languages.
 */
router.get('/languages', (req, res) => {
  res.json({ languages: SUPPORTED_LANGUAGES });
});

module.exports = router;
