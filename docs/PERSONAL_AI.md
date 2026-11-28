# Personal AI configuration

Implemented 2026-11-28 against the live SKO general integration contract v2.14.0.
This supersedes the earlier leased-credential approach for this adapter.

## User workflow

Sign in, then open **Profile & AI** in the top user bar. The shared SKO launcher
provides text AI setup. Choose **Set up / manage AI** (or Add), select/create a
personal provider connection and model, and approve both direct execution and
application credential storage. The app imports the selected default text
connection. To change models, reopen setup, change the default in the gateway
consent screen, and authorize again. The model selector displays the locally
imported connection; it does not silently select other saved accounts.

Analysis, metric explanations, help, interpretations and rubric evaluation
route through the same app LLM service and use the signed-in user's connection.
Existing layer/file SSE progress is retained; the provider adapter also supports
streaming through `onChunk`. Only text generation is exposed by this app.

Disconnect removes the application's stored provider credentials. Existing
in-flight requests may finish. Logging out invalidates the local Google login
session; the encrypted personal configuration remains available after sign-in,
as explicitly consented in the current application-storage contract. There is
no raw-key memory cache to clear. Changes made in the gateway require reconnect
in this app. Gateway revocation blocks future exports; rotate the provider key
to invalidate a key already imported by an application.

## Deployment setup

1. Register Neo-CohMetrix in `https://oauth.skoonline.org/genai/#administration`.
   Enable **oauth** and **genai**. Keep any existing SMTP permissions.
2. Register the exact OAuth callback
   `https://YOUR_APP_HOST/api/auth/oauth/callback` and GenAI callback
   `https://YOUR_APP_HOST/api/ai/callback` in their respective fields.
3. Set `OAUTH_BASE_URL` and `GENAI_ORIGIN` to `https://oauth.skoonline.org`.
   Set `PROXY_CLIENT_ID`, `PROXY_CLIENT_SECRET`, `GENAI_CALLBACK_URL`, and a
   stable `GENAI_TOKEN_ENCRYPTION_KEY` (32 random bytes / 64 hex characters).
   Inject secrets through the deployment secret manager. Never commit values.
4. Use the existing private GCS bucket, or set `GENAI_GCS_BUCKET`. Grant the app
   runtime service account read/write/delete access. Records use the separate
   `personal-ai/v1/` prefix and AES-256-GCM with owner/path authentication.
   There is no memory fallback for credentials, auth transactions or usage receipts.
5. Set `GENAI_ENABLED=true` after the above setup. Restart and sign in again.
   Google login then uses the confidential SKO OAuth protocol and stores its SSO
   receipt encrypted on the backend. Email users use SKO's verified email-token
   SSO handoff. Existing legacy Google sessions must sign in again for a receipt.

The gate defaults to false to preserve existing deployed app-key behavior until
registered credentials and storage are configured. When enabled, missing or
failed personal setup blocks generation; it never falls back to app-funded keys.
User identity, project paths and administrator checks retain their verified
email basis. Existing SMTP account workflows, GCS document data and xAPI remain
unchanged. The new data prefix does not migrate existing documents.

The live documentation and SDK were reachable on 2026-11-28. Authenticated app
registration, private bucket access, user consent and live provider execution
still require deployment verification; public documentation alone proves none
of these. No production secret or account was used during implementation.

## Execution and accounting

The gateway SSO flow binds setup to the initiating app identity. Callback state
is bound to a Secure HttpOnly SameSite cookie and encrypted one-use server
transaction, protected with PKCE. The initiating app session is revalidated at
callback. Storage generation preconditions reject stale imports after disconnect
or a competing update. Provider keys and SSO receipts never reach browser JSON.

Explicit storage consent permits `credentialStorage: application` with
`expiresAt: null`. The app validates app ownership, text capability and personal
connection type, then stores the handoff encrypted. It discards the temporary
gateway grant tokens. Generation and backend restarts do not renew gateway
configuration. Each generation reads the app's encrypted configuration from GCS
and executes directly using the pinned gateway transport.

The transport rejects redirects and private network addresses, including at
DNS socket lookup. OpenAI-compatible, Azure and Anthropic text transports retain
model selection and supported output ceilings. Existing system/prompt length
instructions are retained. Unknown model maximums use the application's explicit
requested output budget, without claiming it is the provider's maximum.

No paid-request retries or provider/key fallback are implemented. Missing usage
is recorded as unknown, with an uncertain outcome; it is never presented as a
verified zero-token call. Per-session UI counters are measured totals since this
process observed the session, not a billing ledger. The durable encrypted
`operations/<uuid>` receipt is written before provider dispatch and updated with
measured usage and outcome. A crash or failed outcome write leaves an uncertain
receipt. Receipt-write failure before dispatch prevents the provider call.
Personal requests bypass the app's funded-balance checks and do not debit app
credit: the provider bills the user's account. Monetary estimates for personal
models are unavailable, not provider tariff evidence.

Concurrency is bounded at eight active calls per account/process by default
(`GENAI_MAX_INFLIGHT=1..16`), and 32 across the process. Up to 64 additional requests wait in a bounded queue; excess requests fail
before provider dispatch. These are process-local limits; coordinate deployment
instance limits separately. Existing pipeline failure reporting remains in use.
Shared funded connections are refused pending delegated credentials and budgets.

## Validation

`npm test` covers authentication, encrypted persistence/restart, user and path
isolation, one-use state, stale imports after disconnect, confidential Google
login and logout, identity-bound setup, callback replay, direct generation and
streaming, known/unknown usage, provider-error sanitization, private-address
blocking and no automatic retry/fallback. Tests use synthetic identities and
mock providers; they do not send real email or paid model requests.

After deploying with secrets, manually verify Google and email sign-in, opening
the shared modal, cancel/reconnect, selected model, disconnect, a real analysis,
and persistence after backend restart with two separate user accounts. Inspect
private operation receipts for usage; do not print credentials for debugging.
