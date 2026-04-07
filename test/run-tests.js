const assert = require('assert');
const { verifyToken } = require('../lib/verifyToken.js');

// Simple mock fetch implementation to simulate provider responses
function makeMockFetch() {
  return async function mockFetch(url, options = {}) {
    // Simulate abort
    if (options.signal && options.signal.aborted) {
      const e = new Error('Aborted');
      e.name = 'AbortError';
      throw e;
    }

    // Read body if present and try to parse JSON when applicable
    let bodyText = '';
    let parsedBody = null;
    if (options.body) {
      if (typeof options.body === 'string') {
        bodyText = options.body;
        try {
          if (bodyText.trim().startsWith('{')) parsedBody = JSON.parse(bodyText);
        } catch (e) {
          parsedBody = null;
        }
      } else if (options.body instanceof URLSearchParams) {
        bodyText = options.body.toString();
      } else if (options.body instanceof Object && options.headers && options.headers['Content-Type'] === 'application/json') {
        bodyText = JSON.stringify(options.body);
        parsedBody = options.body;
      }
    }

    // Cloudflare Turnstile
    if (url.includes('challenges.cloudflare.com')) {
      // Prefer exact matching using parsed JSON when available
      const tokenVal = parsedBody?.response || (bodyText || '');
      const isValid = tokenVal === 'valid-cloud';
      const isInvalid = tokenVal === 'invalid-cloud';
      const resp = isValid
        ? { success: true, challenge_ts: new Date().toISOString(), hostname: 'example.com', action: 'submit', 'error-codes': [] }
        : isInvalid
        ? { success: false, 'error-codes': ['invalid-input-response'] }
        : { success: false, 'error-codes': ['missing-input-response'] };
      return {
        ok: true,
        json: async () => resp,
        status: 200,
        statusText: 'OK'
      };
    }

    // Google reCAPTCHA
    if (url.includes('www.google.com/recaptcha')) {
      // Check for v3 (render=sitekey) by token prefix
      const isV3 = bodyText.includes('valid-recaptcha3');
      const isV3low = bodyText.includes('low-recaptcha3');
      const isV2 = bodyText.includes('valid-recaptcha2');
      if (isV3) {
        return { ok: true, json: async () => ({ success: true, score: 0.9, action: 'submit', 'error-codes': [] }) , status:200, statusText:'OK'};
      }
      if (isV3low) {
        return { ok: true, json: async () => ({ success: true, score: 0.2, action: 'submit', 'error-codes': [] }) , status:200, statusText:'OK'};
      }
      if (isV2) {
        return { ok: true, json: async () => ({ success: true, 'error-codes': [] }) , status:200, statusText:'OK'};
      }
      return { ok: true, json: async () => ({ success: false, 'error-codes': ['invalid-input-response'] }) , status:200, statusText:'OK'};
    }

    // Default: simulate network error
    return { ok: false, status: 500, statusText: 'Server Error', json: async () => ({}) };
  };
}

async function run() {
  // Replace global.fetch with mock
  global.fetch = makeMockFetch();

  console.log('1) Cloudflare valid token');
  let res = await verifyToken('valid-cloud', 'cloudflare', 'secret');
  assert.strictEqual(res.success, true, 'Expected cloudflare valid token to succeed');

  console.log('2) Cloudflare invalid token');
  res = await verifyToken('invalid-cloud', 'cloudflare', 'secret');
  assert.strictEqual(res.success, false, 'Expected cloudflare invalid token to fail');
  assert.ok(res.error_codes && res.error_codes.includes('invalid-input-response'), 'Expected invalid-input-response');

  console.log('3) Cloudflare token too long');
  const longToken = 'a'.repeat(2050);
  res = await verifyToken(longToken, 'cloudflare', 'secret');
  assert.strictEqual(res.success, false, 'Expected too-long token to fail');
  assert.ok(res.error_codes && res.error_codes.includes('token-too-long'));

  console.log('4) reCAPTCHA v2 valid');
  res = await verifyToken('valid-recaptcha2', 'recaptcha2', 'secret');
  assert.strictEqual(res.success, true, 'Expected recaptcha v2 valid token to succeed');

  console.log('5) reCAPTCHA v3 high score');
  res = await verifyToken('valid-recaptcha3', 'recaptcha3', 'secret', { score_threshold: 0.5 });
  assert.strictEqual(res.success, true, 'Expected recaptcha v3 high score to pass');
  assert.strictEqual(typeof res.score, 'number');

  console.log('6) reCAPTCHA v3 low score fails');
  res = await verifyToken('low-recaptcha3', 'recaptcha3', 'secret', { score_threshold: 0.5 });
  assert.strictEqual(res.success, false, 'Expected recaptcha v3 low score to fail');

  console.log('\nAll tests passed');
}

run().catch(err => {
  console.error('Tests failed:', err);
  process.exit(1);
});
