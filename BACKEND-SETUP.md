# Backend CAPTCHA Verification Setup

This guide explains how to add server-side token verification to secure your CAPTCHA implementation.

## Overview

The component captures a token from the CAPTCHA provider (Cloudflare or Google). This token **must be verified on your backend** to ensure it's legitimate. Without backend verification, anyone can bypass the component and submit your form directly.

## Architecture

```
1. User completes CAPTCHA in browser
2. Component receives token from provider
3. Component sends token to backend (in form data)
4. Backend calls CAPTCHA provider's API to verify token
5. Backend accepts/rejects the form submission based on result
```

## Setup Steps

### Step 1: Get Your Secret Keys

You need the **private/secret key** from your CAPTCHA provider (not the public site key):

**Cloudflare Turnstile:**
- Dashboard: https://dash.cloudflare.com/
- Navigate to Turnstile → Sites
- Copy the "Secret Key"

**Google reCAPTCHA:**
- Console: https://www.google.com/recaptcha/admin
- Select your site
- Copy the "Secret Key"

### Step 2: Store Secret Keys in Budibase

In Budibase, add your secret key as an environment variable:

1. Go to **Settings** → **Environment Variables**
2. Add variable: `CAPTCHA_SECRET_KEY` (or provider-specific like `TURNSTILE_SECRET_KEY`)
3. Set the value to your secret key
4. **Mark as secure** so it's not exposed to the frontend

### Step 3: Create a Verification Query in Budibase

In your Budibase app, create a new **REST Query** or **JavaScript Query** to verify tokens.

#### Option A: REST Query (Recommended for simple cases)

1. Create a new REST query called `verifyCaptcha`
2. **Method:** POST
3. **URL:** `https://your-backend.com/api/verify-captcha` (if using external backend) OR use JS Query
4. **Headers:**
   ```json
   {
     "Content-Type": "application/json"
   }
   ```
5. **Body:**
   ```json
   {
     "token": "{{ form1.fields.captchaToken }}",
     "provider": "cloudflare",
     "remoteip": "{{ user.ipAddress }}"
   }
   ```

#### Option B: JavaScript Query (Recommended for built-in Node.js)

1. Create a new **JavaScript Query** called `verifyCaptcha`
2. Use this code:

```javascript
const { verifyToken } = require('/path/to/lib/verifyToken.js');

const token = data.token; // from form
const provider = 'cloudflare'; // or 'recaptcha2', 'recaptcha3'
const secretKey = process.env.CAPTCHA_SECRET_KEY;

const result = await verifyToken(token, provider, secretKey, {
  remoteip: context.request?.ip,
});

return result;
```

### Step 4: Add Verification to Your Form Submit

In your form's **On Submit** handler:

1. **First**: Run the `verifyCaptcha` query
2. **Then**: Check the result
3. **If valid** → proceed with form submission
4. **If invalid** → show error

Example workflow:

```javascript
// First, verify the CAPTCHA token
const captchaResult = await verifyCaptcha.trigger();

if (!captchaResult.success) {
  utils.showNotification({
    type: 'error',
    title: 'Verification Failed',
    description: captchaResult.error || 'CAPTCHA verification failed. Please try again.',
  });
  return; // Stop form submission
}

// CAPTCHA verified, now submit the form
await yourFormSubmitQuery.trigger();
```

Or in a Budibase Workflow:

```
Trigger: On Form Submit → 
  ↓
  Step 1: Verify CAPTCHA (JavaScript/REST query)
  ↓
  Step 2: Check verification result
    If success → Execute main form logic
    If failure → Return error, stop workflow
```

## Using the Verification Module

The `lib/verifyToken.js` module exports a single function:

```javascript
const { verifyToken } = require('./lib/verifyToken.js');

const result = await verifyToken(
  token,           // string (from CAPTCHA component)
  provider,        // 'cloudflare' | 'recaptcha2' | 'recaptcha3'
  secretKey,       // your private key
  {
    remoteip: '1.2.3.4',          // optional: user's IP address (recommended)
    action: 'submit',              // optional: for reCAPTCHA v3 only
    score_threshold: 0.5,          // optional: for reCAPTCHA v3 only (0.0-1.0)
    // Cloudflare-specific options:
    idempotency_key: 'uuid-here',  // optional: for safe retries (UUID format)
    timeout: 10000,                // optional: request timeout in ms (default: 10000)
    expectedHostname: 'example.com', // optional: validate hostname matches
    expectedAction: 'submit',       // optional: validate action matches
  }
);

// result.success: boolean (true if valid, false if invalid or verification failed)
// result.score: number (reCAPTCHA v3 only, 0.0-1.0)
// result.error: string (error message if verification failed)
// result.raw: Object (full response from CAPTCHA provider)
```

## Integration testing (live provider)

We include a small integration test runner that calls the real provider `siteverify` endpoints. This is useful to confirm your secret keys and token flow are correct.

- Script: `test/integration-run.js`
- NPM script: `npm run test:integration`

Usage:

1. Generate a fresh token from the client (complete the widget in a browser) and copy it immediately — tokens are single-use and expire quickly.
2. Export your secret keys and tokens in the shell where you'll run the test:

```bash
export TURNSTILE_SECRET_KEY="<your_cloudflare_secret>"
export TURNSTILE_TOKEN="<token_from_browser>"
export RECAPTCHA_SECRET_KEY="<your_google_secret>"
export RECAPTCHA_V2_TOKEN="<token_from_browser_v2>"
export RECAPTCHA_V3_TOKEN="<token_from_browser_v3>"
# Optional: remote IP and score threshold
export TURNSTILE_REMOTEIP="1.2.3.4"
export RECAPTCHA_REMOTEIP="1.2.3.4"
export RECAPTCHA_SCORE_THRESHOLD="0.5"
```

3. Run the integration runner:

```bash
npm run test:integration
```

See `test/INTEGRATION.md` for detailed instructions and troubleshooting tips. Keep secrets out of version control and CI logs.
### Cloudflare-Specific Best Practices

The module implements Cloudflare's recommended best practices:

1. **Timeout Handling**: Request timeout defaults to 10 seconds (configurable)
2. **Token Validation**: Validates token format and length (max 2048 characters)
3. **Idempotency Keys**: Support for UUID-based retry safety
4. **Hostname Validation**: Verify token was generated from expected domain (security)
5. **Action Validation**: Verify token action matches intent (if using Turnstile actions)
6. **Token Age Warnings**: Logs when token approaches 5-minute expiry

## Responses

### Cloudflare Turnstile Response

```javascript
{
  success: true,
  error_codes: [],
  raw: { /* full response from Cloudflare */ }
}
```

**Possible error codes:**
- `missing-input-secret`: Secret key is missing or invalid
- `missing-input-response`: Response token is missing
- `invalid-input-secret`: Secret key is invalid
- `invalid-input-response`: Response token is invalid or expired
- `timeout-or-duplicate`: Token expired or already used

### reCAPTCHA v2 Response

```javascript
{
  success: true,
  challenge_ts: "2021-01-01T12:00:00Z",
  hostname: "example.com",
  error_codes: [],
  raw: { /* full response from Google */ }
}
```

**Possible error codes:**
- `missing-input-secret`: Secret key is missing
- `missing-input-response`: Response token is missing
- `invalid-input-secret`: Secret key is invalid
- `invalid-input-response`: Response token is invalid or expired

### reCAPTCHA v3 Response

```javascript
{
  success: true,
  score: 0.9,                 // 0.0 = bot, 1.0 = human
  action: "submit",
  challenge_ts: "2021-01-01T12:00:00Z",
  hostname: "example.com",
  score_threshold: 0.5,       // your configured threshold
  error_codes: [],
  raw: { /* full response from Google */ }
}
```

**Score interpretation:**
- 1.0 = very likely legitimate user
- 0.9 = likely legitimate user
- 0.5 = uncertain
- 0.1 = likely a bot
- 0.0 = very likely a bot

## Best Practices

### Security

1. ✅ **Always verify on the backend** — never trust frontend validation
2. ✅ **Keep secret keys secure** — use environment variables, never commit to git
3. ✅ **Include remoteip** — helps the CAPTCHA provider detect patterns
4. ✅ **For reCAPTCHA v3:Get score and action** — verify the action matches your intent
5. ✅ **Monitor failed verifications** — can indicate attacks

### Implementation

1. **Disable frontend form submission on verification failure** — don't let the form submit if verification fails
2. **Log verification results** — track successes and failures for debugging
3. **Handle timeouts gracefully** — show a user-friendly error message
4. **Refresh reCAPTCHA v3 regularly** — the component automatically refreshes every 90 seconds

## Example: Complete Budibase Workflow

Here's a complete example setup in Budibase:

### 1. Component Setup

In your form, add the budiCAPTCHA component with:
- **Provider:** cloudflare (or your choice)
- **Site Key:** your public site key
- **Field:** `captchaToken` (optional, or use hidden field)

### 2. Create verifyCaptcha Query

```javascript
// JavaScript Query: verifyCaptcha
const { verifyToken } = require('./lib/verifyToken.js');

const result = await verifyToken(
  form1.data.captchaToken,      // token from form
  'cloudflare',                  // provider
  process.env.CAPTCHA_SECRET_KEY,
  { remoteip: context.request.ip }
);

return result;
```

### 3. Form Submit Handler

```javascript
// On Form Submit button click
const captchaVerification = await verifyCaptcha.trigger();

if (!captchaVerification.success) {
  utils.showNotification({
    type: 'error',
    message: 'Please complete the CAPTCHA verification',
  });
  return;
}

// Verification passed, submit form
await submitUserDataQuery.trigger();
utils.showNotification({
  type: 'success',
  message: 'Form submitted successfully!',
});
```

## Troubleshooting

| Issue | Cause | Solution |
|-------|-------|----------|
| `success: false, error: "Token is required"` | Component didn't set a token | Ensure user completed the CAPTCHA challenge |
| `success: false, error: "Secret key is required"` | Secret key not in env vars | Add `CAPTCHA_SECRET_KEY` to environment variables |
| `success: false, error_codes: ["invalid-input-response"]` | Token is invalid or expired | Token was tampered with or has expired (usually 5 min) |
| `success: false, error_codes: ["timeout-or-duplicate"]` | Token already used | Verify same token once only; refresh after use |
| Network error when calling verification API | CAPTCHA provider unreachable | Check firewall/CSP policies, ensure provider domains are whitelisted |
| `success: false, error_codes: ["token-too-long"]` | Token exceeds 2048 characters | Rare; indicates malformed token or tampering |

## Advanced Example: Cloudflare with Security Checks

Here's a more robust implementation that validates hostname and uses idempotency keys:

```javascript
const crypto = require('crypto');
const { verifyToken } = require('./lib/verifyToken.js');

// In your Budibase query or API endpoint:
async function verifyCaptchaSecure(formData, userIP, expectedHostname) {
  const token = formData.captchaToken;
  
  // Generate idempotency key for retry safety
  const idempotencyKey = crypto.randomUUID();
  
  const result = await verifyToken(
    token,
    'cloudflare',
    process.env.CAPTCHA_SECRET_KEY,
    {
      remoteip: userIP,
      idempotency_key: idempotencyKey,
      expectedHostname: expectedHostname, // e.g., 'example.com'
      timeout: 8000, // 8 second timeout
    }
  );

  if (!result.success) {
    return {
      valid: false,
      reason: result.error_codes?.[0] || 'verification_failed',
      message: mapErrorCode(result.error_codes?.[0]),
    };
  }

  // Additional security checks
  if (result.validation_failed_reason) {
    console.warn('[captcha] Validation check failed:', result.validation_failed_reason);
    return {
      valid: false,
      reason: 'validation_failed',
      message: 'Security validation failed',
    };
  }

  return {
    valid: true,
    token_age_seconds: calculateTokenAge(result.challenge_ts),
    hostname: result.hostname,
  };
}

function mapErrorCode(errorCode) {
  const messages = {
    'missing-input-secret': 'Server configuration error',
    'invalid-input-secret': 'Server configuration error',
    'missing-input-response': 'Please complete the CAPTCHA',
    'invalid-input-response': 'CAPTCHA validation failed',
    'bad-request': 'Invalid request format',
    'timeout-or-duplicate': 'Token expired or already used',
    'internal-error': 'Verification service error',
  };
  return messages[errorCode] || 'Verification failed';
}

function calculateTokenAge(challengeTs) {
  if (!challengeTs) return null;
  return Math.floor((Date.now() - new Date(challengeTs).getTime()) / 1000);
}
```

## Additional Resources

- **Cloudflare Turnstile Docs:** https://developers.cloudflare.com/turnstile/
- **Google reCAPTCHA Docs:** https://developers.google.com/recaptcha
- **Budibase Automation Docs:** https://docs.budibase.com/docs/automation
