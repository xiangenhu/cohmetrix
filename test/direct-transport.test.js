const { test } = require('node:test');
const assert = require('node:assert/strict');
const { directComplete, createProviderFetch } = require('../src/vendor/sko/direct-execution');
const session = { execution: 'direct', credentialStorage: 'application', expiresAt: null, connection: { id: 'synthetic', provider: 'openai', model: 'synthetic-model', endpoint: 'https://api.openai.com/v1', apiKey: 'synthetic-secret', maxTokens: 2000 } };
test('direct streaming preserves text, model and measured provider usage', async () => {
  let calls = 0, output = '';
  const stream = [
    'data: {"choices":[{"delta":{"content":"Hello 世界"}}]}\n\n',
    'data: {"choices":[{"finish_reason":"stop"}],"usage":{"prompt_tokens":8,"completion_tokens":3}}\n\n',
    'data: [DONE]\n\n',
  ].join('');
  const bytes = new TextEncoder().encode(stream);
  const safeFetch = async (url, options) => {
    calls++; assert.equal(url, 'https://api.openai.com/v1/chat/completions');
    assert.equal(JSON.parse(options.body).model, 'synthetic-model');
    assert.equal(JSON.parse(options.body).max_completion_tokens, 1000);
    return new Response(new ReadableStream({ start(controller) { for (const byte of bytes) controller.enqueue(new Uint8Array([byte])); controller.close(); } }));
  };
  const result = await directComplete(session, { messages: [{ role: 'user', content: 'Synthetic prompt' }], maxTokens: 1000 }, text => { output += text; }, safeFetch);
  assert.equal(output, 'Hello 世界'); assert.deepEqual(result.usage, { input: 8, output: 3 }); assert.equal(calls, 1);
});
test('provider failure is sanitized and never retried; private endpoints are blocked', async () => {
  let calls = 0;
  await assert.rejects(directComplete(session, { messages: [{ role: 'user', content: 'Synthetic' }] }, null, async () => { calls++; return new Response('synthetic-private-error', { status: 429 }); }), error => !error.message.includes('synthetic-private-error') && /No automatic retry/.test(error.message));
  assert.equal(calls, 1);
  await assert.rejects(createProviderFetch('https://127.0.0.1')('https://127.0.0.1/chat/completions', {}), /Blocked provider/);
});
