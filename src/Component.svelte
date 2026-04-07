<script>
  import { onMount, onDestroy, createEventDispatcher, getContext } from "svelte";
  import { get } from "svelte/store";


  export let sitekey = "";
  export let theme = "auto";
  export let size = "normal";
  export let action = "submit";
  export let provider = "cloudflare";
  export let alignment = "left";
  export let field = "";
  export let validation = [];

  const dispatch = createEventDispatcher();

  const { styleable } = getContext("sdk");
  const component = getContext("component");
  const form = getContext("form");
  const formStepContext = getContext("form-step");

  // This will be true, if the component gets placed outside of the form, which we are requiring inside the form component.
  $: outsideForm = !form;

  const formApi = form?.formApi;

  // Form field integration — writes the token into the form's data and applies validation rules
  let fieldApi = null;
  let fieldError = null;
  let unsubFieldStore = null;
  let mounted = false;

  function setupFormField() {
    unsubFieldStore?.();
    unsubFieldStore = null;
    fieldApi = null;
    if (!formApi) return;
    // If field is set, use it. If not, register a hidden field and ensure validation includes required.
    let key = field;
    let useHidden = false;
    // Clone validation array if present, otherwise start with empty
    let validationRules = validation && Array.isArray(validation) ? validation.slice() : [];

    if (!field) {
      // Always register a hidden token field when no explicit field was provided
      key = "_bb_captcha_token";
      useHidden = true;
    }

    // Ensure there is a required validation rule for the CAPTCHA token so the form
    // cannot be submitted without a valid token. If the consumer has provided their
    // own validation rules, we only add the required rule when one isn't already
    // present.
    // Budibase's UIFieldValidationRule shape: { type: <FieldType>, constraint: <handler key>, error: <message> }
    // The validator engine dispatches on rule.constraint, not rule.type.
    // type must be "string" so parseType returns the token value as-is prior to running requiredHandler.
    const hasRequired = validationRules.some((r) => r && r.constraint === "required");
    if (!hasRequired) {
      validationRules.push({ type: "string", constraint: "required", error: "Please complete the CAPTCHA" });
    }

    if (!key) return;
    const step = formStepContext ? (get(formStepContext) || 1) : 1;

    // registerField(field, type, defaultValue, disabled, readonly, validationRules, step)
    // IMPORTANT: readonly must be false so Budibase includes this field in validation.
    // Readonly fields are excluded from the form's validate() pass, which would allow
    // the form to submit without a CAPTCHA token.
    // Use null as default so Budibase's Required constraint (value != null && value !== "") blocks submission.
    const store = formApi.registerField(key, "string", null, false, false, validationRules, step);
    if (store?.subscribe) {
      unsubFieldStore = store.subscribe((v) => {
        fieldApi = v?.fieldApi ?? null;
        fieldError = v?.fieldState?.error ?? null;
        // Sync current token into newly obtained fieldApi (handles setup-after-complete race)
        if (fieldApi && token) fieldApi.setValue(token);
      });
    }
  }

  // Re-register whenever the bound field name or validation rules change (after mount)
  $: if (mounted && formApi) {
    field, validation;
    setupFormField();
  }

  onMount(() => {
    setupFormField();
    mounted = true;
  });



  onDestroy(() => {
    fieldApi?.deregister();
    unsubFieldStore?.();
    if (recaptchaV3Interval) clearInterval(recaptchaV3Interval);
    // Cleanup invisible submit listener
    try {
      if (attachedFormEl && submitListener) {
        attachedFormEl.removeEventListener('submit', submitListener);
      }
    } catch (_) {}
  });

  let widgetEl;
  let widgetId;
  let recaptchaWidgetId;
  let token = null;
  let errorMsg = null;
  let loadError = false;
  // For invisible Cloudflare widgets: track submit interception
  let submitListener = null;
  let pendingSubmitForm = null;
  let attachedFormEl = null;

  $: missingKey = !sitekey || sitekey.trim() === "";

  const TURNSTILE_SRC = "https://challenges.cloudflare.com/turnstile/v0/api.js";
  const RECAPTCHA_SRC = "https://www.google.com/recaptcha/api.js";
  const CALLBACK_NAME = "__bb_captcha_cb__";

  function loadTurnstileScript() {
    return new Promise((resolve, reject) => {
      if (window.turnstile) return resolve();
      if (document.querySelector(`script[src^="${TURNSTILE_SRC}"]`)) {
        const interval = setInterval(() => {
          if (window.turnstile) { clearInterval(interval); resolve(); }
        }, 100);
        setTimeout(() => { clearInterval(interval); reject(new Error("Timeout")); }, 10000);
        return;
      }
      const callbackName = CALLBACK_NAME + Date.now();
      window[callbackName] = () => { delete window[callbackName]; resolve(); };
      const script = document.createElement("script");
      script.src = `${TURNSTILE_SRC}?render=explicit&onload=${callbackName}`;
      script.async = true;
      script.defer = true;
      script.onerror = () => reject(new Error("Failed to load Turnstile script"));
      document.head.appendChild(script);
    });
  }

  function loadRecaptchaScript() {
    return new Promise((resolve, reject) => {
      if (window.grecaptcha) return resolve();
      if (document.querySelector(`script[src^="${RECAPTCHA_SRC}"]`)) {
        const interval = setInterval(() => {
          if (window.grecaptcha) { clearInterval(interval); resolve(); }
        }, 100);
        setTimeout(() => { clearInterval(interval); reject(new Error("Timeout")); }, 10000);
        return;
      }
      const script = document.createElement("script");
      script.src = `${RECAPTCHA_SRC}?render=explicit`;
      script.async = true;
      script.defer = true;
      script.onerror = () => reject(new Error("Failed to load reCAPTCHA script"));
      document.head.appendChild(script);
      const interval = setInterval(() => {
        if (window.grecaptcha) { clearInterval(interval); resolve(); }
      }, 100);
      setTimeout(() => { clearInterval(interval); reject(new Error("Timeout")); }, 10000);
    });
  }

  function loadRecaptchaV3Script() {
    return new Promise((resolve, reject) => {
      // v3 script uses ?render=SITEKEY
      const v3Src = `${RECAPTCHA_SRC}?render=${sitekey}`;
      if (window.grecaptcha && window.grecaptcha.execute) return resolve();
      if (document.querySelector(`script[src^="${RECAPTCHA_SRC}?render="]`)) {
        const interval = setInterval(() => {
          if (window.grecaptcha?.execute) { clearInterval(interval); resolve(); }
        }, 100);
        setTimeout(() => { clearInterval(interval); reject(new Error("Timeout")); }, 10000);
        return;
      }
      const script = document.createElement("script");
      script.src = v3Src;
      script.async = true;
      script.defer = true;
      script.onerror = () => reject(new Error("Failed to load reCAPTCHA v3 script"));
      document.head.appendChild(script);
      const interval = setInterval(() => {
        if (window.grecaptcha?.execute) { clearInterval(interval); resolve(); }
      }, 100);
      setTimeout(() => { clearInterval(interval); reject(new Error("Timeout")); }, 10000);
    });
  }

  function retryTurnstile() {
    errorMsg = null;
    if (widgetId !== undefined && window.turnstile?.reset) {
      try { window.turnstile.reset(widgetId); } catch (_) {}
    }
  }

  async function executeRecaptchaV3() {
    if (!window.grecaptcha?.execute || !sitekey) return;
    try {
      const t = await window.grecaptcha.execute(sitekey, { action: action || "submit" });
      token = t;
      if (fieldApi) fieldApi.setValue(t);
      dispatch("token", { token: t });
    } catch (e) {
      console.error("[bb-captcha] reCAPTCHA v3 execute error:", e);
    }
  }

  let scriptReady = false;
  let recaptchaReady = false;
  let recaptchaV3Ready = false;
  let recaptchaV3Interval = null;

  function rerender() {
    if (!widgetEl) return;
    widgetEl.innerHTML = "";
    token = null;
    errorMsg = null;
    if (fieldApi) fieldApi.setValue("");
    if (provider === "cloudflare") {
      if (!window.turnstile) return;
      if (widgetId !== undefined && window.turnstile?.remove) {
        try { window.turnstile.remove(widgetId); } catch (_) {}
      }
        widgetId = window.turnstile.render(widgetEl, {
        sitekey,
        theme,
        size,
        action,
          callback: (t) => {
          token = t;
          errorMsg = null;
          if (fieldApi) fieldApi.setValue(t);
          dispatch("token", { token: t });
            // If an invisible-mode submit was waiting, submit the form now
            try {
              if (pendingSubmitForm) {
                // Use requestSubmit if available to respect form semantics
                if (typeof pendingSubmitForm.requestSubmit === 'function') {
                  pendingSubmitForm.requestSubmit();
                } else if (typeof pendingSubmitForm.submit === 'function') {
                  pendingSubmitForm.submit();
                }
                pendingSubmitForm = null;
              }
            } catch (e) {
              // ignore submission errors
              pendingSubmitForm = null;
            }
        },
        "error-callback": () => {
          errorMsg = size === "invisible"
            ? "Verification failed. Please try again."
            : "Verification failed. Please complete the challenge below.";
          token = null;
          if (fieldApi) fieldApi.setValue("");
          dispatch("error");
          // Turnstile hides itself on error; reset so the widget stays visible
          if (widgetId !== undefined && window.turnstile?.reset) {
            try { window.turnstile.reset(widgetId); } catch (_) {}
          }
        },
        "expired-callback": () => {
          token = null;
          errorMsg = size === "invisible"
            ? "Challenge expired. Please try again."
            : "Challenge expired. Please complete the challenge below.";
          if (fieldApi) fieldApi.setValue("");
          dispatch("expired");
          if (widgetId !== undefined && window.turnstile?.reset) {
            try { window.turnstile.reset(widgetId); } catch (_) {}
          }
        }
      });
      // If using invisible mode, intercept the containing form's submit to execute Turnstile
      if (size === 'invisible') {
        // Find closest form element
        let formEl = widgetEl && widgetEl.closest && widgetEl.closest('form');
        // Fallback to formApi's element if available
        if (!formEl && formApi && formApi.formElement) formEl = formApi.formElement;

        if (formEl && !submitListener) {
          submitListener = function (e) {
            // Prevent double handling
            try { e.preventDefault(); } catch (_) {}
            // Mark pending submit so token callback will re-submit
            pendingSubmitForm = formEl;
            // Execute the invisible widget to obtain a token, which will trigger the callback
            try {
              if (widgetId !== undefined && window.turnstile?.execute) {
                window.turnstile.execute(widgetId);
              } else {
                // If execute isn't available, fallback to submitting anyway
                if (typeof formEl.requestSubmit === 'function') formEl.requestSubmit();
                else if (typeof formEl.submit === 'function') formEl.submit();
                pendingSubmitForm = null;
              }
            } catch (err) {
              pendingSubmitForm = null;
              if (typeof formEl.requestSubmit === 'function') formEl.requestSubmit();
              else if (typeof formEl.submit === 'function') formEl.submit();
            }
          };
          formEl.addEventListener('submit', submitListener);
          attachedFormEl = formEl;
        }
      }
    } else if (provider === "recaptcha2") {
      if (!window.grecaptcha) return;
      // Only render if not already rendered in this element
      if (typeof recaptchaWidgetId === "number" && widgetEl.hasChildNodes()) {
        // Widget already rendered, just reset
        window.grecaptcha.reset(recaptchaWidgetId);
      } else {
        recaptchaWidgetId = window.grecaptcha.render(widgetEl, {
          sitekey,
          theme: theme === "dark" ? "dark" : "light",
          size: size === "compact" ? "compact" : "normal",
          callback: (t) => {
            token = t;
            errorMsg = null;
            if (fieldApi) fieldApi.setValue(t);
            dispatch("token", { token: t });
          },
          "error-callback": () => {
            errorMsg = "Verification failed. Please try again.";
            token = null;
            if (fieldApi) fieldApi.setValue("");
            if (window.grecaptcha && typeof recaptchaWidgetId === "number") {
              window.grecaptcha.reset(recaptchaWidgetId);
            }
            dispatch("error");
          },
          "expired-callback": () => {
            token = null;
            errorMsg = "Challenge expired. Please try again.";
            if (fieldApi) fieldApi.setValue("");
            if (window.grecaptcha && typeof recaptchaWidgetId === "number") {
              window.grecaptcha.reset(recaptchaWidgetId);
            }
            dispatch("expired");
          }
        });
      }
    }
  }

  // Re-render when any prop changes after initial load (v2/cloudflare only — v3 has no widget)
  $: sitekey, theme, size, action, provider, (scriptReady || recaptchaReady) && widgetEl && !missingKey && rerender();

  onMount(async () => {
    if (missingKey) return;
    if (provider === "cloudflare") {
      try {
        await loadTurnstileScript();
        scriptReady = true;
      } catch (e) {
        loadError = true;
        console.error("[bb-captcha] Script load error:", e);
      }
    } else if (provider === "recaptcha2") {
      try {
        await loadRecaptchaScript();
        recaptchaReady = true;
      } catch (e) {
        loadError = true;
        console.error("[bb-captcha] reCAPTCHA script load error:", e);
      }
    } else if (provider === "recaptcha3") {
      try {
        await loadRecaptchaV3Script();
        recaptchaV3Ready = true;
        await executeRecaptchaV3();
        // Refresh token every 90s to avoid expiry before form submit
        recaptchaV3Interval = setInterval(executeRecaptchaV3, 90000);
      } catch (e) {
        loadError = true;
        console.error("[bb-captcha] reCAPTCHA v3 load error:", e);
      }
    }
  });
</script>

<div use:styleable={$component.styles} class="captcha-wrapper" style:justify-content={alignment === 'center' ? 'center' : alignment === 'right' ? 'flex-end' : 'flex-start'} style:align-items={alignment === 'center' ? 'center' : alignment === 'right' ? 'flex-end' : 'flex-start'}>
  {#if outsideForm}
    <div class="captcha-placeholder error">
      <span class="captcha-icon">
        <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 32 32" aria-hidden="true" focusable="false"><g fill="none" stroke="#c0392b"><path stroke-linecap="round" stroke-width="2" d="M16 18v-6M6.358 27h19.284c1.516 0 2.48-1.62 1.759-2.953l-9.642-17.8c-.757-1.397-2.761-1.397-3.518 0L4.6 24.047C3.877 25.38 4.842 27 6.358 27Z"/><circle fill="#c0392b" cx="16" cy="23" r="1.5"/></g></svg>
      </span>
      <span><strong>{$component.name || "budiCAPTCHA"}</strong> must be placed inside a <strong>Form</strong> or <strong>Form Block</strong> component.</span>
    </div>
  {:else if missingKey}
    <div class="captcha-placeholder">
      <span class="captcha-icon">
        <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 32 32" aria-hidden="true" focusable="false"><g fill="none" stroke="#4a90d9"><path stroke-linecap="round" stroke-width="2" d="M16 18v-6M6.358 27h19.284c1.516 0 2.48-1.62 1.759-2.953l-9.642-17.8c-.757-1.397-2.761-1.397-3.518 0L4.6 24.047C3.877 25.38 4.842 27 6.358 27Z"/><circle fill="#4a90d9" cx="16" cy="23" r="1.5"/></g></svg>
      </span>
      <span>CAPTCHA — set a <strong>Site Key</strong> in the panel to activate</span>
    </div>
  {:else if loadError}
    <div class="captcha-placeholder error">
      <span class="captcha-icon">
        <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 32 32" aria-hidden="true" focusable="false"><g fill="none" stroke="#c0392b"><path stroke-linecap="round" stroke-width="2" d="M16 18v-6M6.358 27h19.284c1.516 0 2.48-1.62 1.759-2.953l-9.642-17.8c-.757-1.397-2.761-1.397-3.518 0L4.6 24.047C3.877 25.38 4.842 27 6.358 27Z"/><circle fill="#c0392b" cx="16" cy="23" r="1.5"/></g></svg>
      </span>
      {#if provider === "cloudflare"}
        <span>Could not load CAPTCHA script. Check that <code>challenges.cloudflare.com</code> is reachable and not blocked by a CSP or ad blocker.</span>
      {:else}
        <span>Could not load CAPTCHA script. Check that <code>www.google.com/recaptcha</code> is reachable and not blocked by a CSP or ad blocker.</span>
      {/if}
    </div>
  {:else if errorMsg}
    <div class="captcha-placeholder error">
      <span class="captcha-icon">
        <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 32 32" aria-hidden="true" focusable="false"><g fill="none" stroke="#c0392b"><path stroke-linecap="round" stroke-width="2" d="M16 18v-6M6.358 27h19.284c1.516 0 2.48-1.62 1.759-2.953l-9.642-17.8c-.757-1.397-2.761-1.397-3.518 0L4.6 24.047C3.877 25.38 4.842 27 6.358 27Z"/><circle fill="#c0392b" cx="16" cy="23" r="1.5"/></g></svg>
      </span>
      <span>{errorMsg}</span>
      {#if provider === "cloudflare"}
        <button class="captcha-retry-btn" on:click={retryTurnstile}>Try again</button>
      {/if}
    </div>
  {/if}

  {#if provider === "recaptcha3" && !missingKey && !loadError && !outsideForm}
    <div class="captcha-placeholder">
      <span class="captcha-icon">
        <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#4a90d9" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>
      </span>
      <span>This form is protected by <strong>reCAPTCHA v3</strong>. No action required.</span>
    </div>
  {/if}

  <div bind:this={widgetEl} class={provider === "recaptcha3" ? "recaptcha3-hidden" : ""}></div>

  {#if fieldError}
    <div class="field-error">
      <span class="field-error-icon">
        <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 32 32" aria-hidden="true" focusable="false"><g fill="none" stroke="#ffffff"><path stroke-linecap="round" stroke-width="2" d="M16 18v-6M6.358 27h19.284c1.516 0 2.48-1.62 1.759-2.953l-9.642-17.8c-.757-1.397-2.761-1.397-3.518 0L4.6 24.047C3.877 25.38 4.842 27 6.358 27Z"/><circle fill="#ffffff" cx="16" cy="23" r="1.5"/></g></svg>
      </span>
      {fieldError}
    </div>
  {/if}
</div>

<style>
  .captcha-wrapper {
    display: flex;
    flex-direction: column;
    gap: 8px;
    min-height: 65px;
    width: 100%;
    margin-top: var(--spectrum-global-dimension-size-200, 32px);
    margin-bottom: var(--spectrum-global-dimension-size-200, 32px);
  }

  .captcha-placeholder {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 12px 16px;
    border: 2px solid #4a90d9;
    border-radius: 6px;
    color: #2c5f8f;
    font-size: 12px;
    background: #f0f7ff;
    width: 100%;
    box-sizing: border-box;
  }

  .captcha-placeholder.error {
    border-color: #e74c3c;
    color: #c0392b;
    background: #fff5f5;
  }

  .recaptcha3-hidden {
    display: none;
  }

  .captcha-icon {
    font-size: 20px;
    flex-shrink: 0;
  }

  .captcha-retry-btn {
    margin-left: auto;
    flex-shrink: 0;
    padding: 4px 10px;
    font-size: 11px;
    font-weight: 600;
    border: 1.5px solid #c0392b;
    border-radius: 4px;
    background: transparent;
    color: #c0392b;
    cursor: pointer;
    white-space: nowrap;
  }
  .captcha-retry-btn:hover {
    background: #c0392b;
    color: #fff;
  }

  .field-error {
    color: var(--spectrum-global-color-red-600, #e34850);
    font-size: var(--spectrum-global-dimension-font-size-75, 12px);
    margin-top: 4px;
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .field-error-icon {
    flex-shrink: 0;
    width: 20px;
    height: 20px;
    margin-right: 2px;
    display: inline-block;
    vertical-align: middle;
  }
</style>
