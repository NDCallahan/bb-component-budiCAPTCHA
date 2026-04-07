Integration test instructions

This guide explains how to run live integration tests against Cloudflare Turnstile and Google reCAPTCHA using your secret keys and freshly-generated tokens.

Steps

1. Start a page that includes the `budiCAPTCHA` component and your site key. This can be a local Budibase app or a static HTML page that renders the widget using your site key.

2. Open the page in a browser and complete the CAPTCHA challenge for the provider you want to test.

3. Retrieve the token from the page:
   - If you bound the token to a form field (recommended), inspect the DOM and copy the value of the field (e.g., `document.querySelector('input[name="_bb_captcha_token"]').value` or the field name you configured).
   - For Cloudflare Turnstile, the token is typically available as the value of an input, or via the callback you configured.
   - For reCAPTCHA, use the callback or inspect form data.

4. Export environment variables in the same shell where you'll run the test:

```bash
export TURNSTILE_SECRET_KEY="your_cloudflare_secret"
export TURNSTILE_TOKEN="token_you_copied"
export RECAPTCHA_SECRET_KEY="your_google_secret"
export RECAPTCHA_V2_TOKEN="token_you_copied_for_v2"
export RECAPTCHA_V3_TOKEN="token_you_copied_for_v3"
# Optional
export RECAPTCHA_SCORE_THRESHOLD="0.5"
```

5. Run the integration test runner:

```bash
npm run test:integration
```

Notes

- Tokens are single-use and expire quickly (usually 5 minutes). Generate tokens immediately before running the test.
- Keep your secret keys out of version control. Use environment variables or secure storage.
- The integration runner will call the provider's siteverify endpoints and print the full response.
- Exit codes: 0 = all tests passed; 2 = some verifications failed; 3 = runner error

Troubleshooting

- If verification returns `timeout-or-duplicate`, generate a new token and try again.
- If verification returns `invalid-input-secret`, double-check your secret key.
- If the provider is unreachable, check network, firewall, and DNS settings.
