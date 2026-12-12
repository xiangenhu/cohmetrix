# Shared Studio account, AI and email

The shared panel now works independently of the legacy `GENAI_ENABLED` switch.
Keep that switch's current value: it controls the existing direct-provider
billing path, not whether users may open shared Profile & AI.

Use the existing registered client `neocohmetrix` with OAuth, SMTP and GenAI.
Retain its existing callbacks and add:

- OAuth: `https://neocohmetrix.skoonline.org/api/studio/oauth/callback`
- GenAI: `https://neocohmetrix.skoonline.org/api/studio/ai/callback`

Bind `PROXY_CLIENT_ID` / `PROXY_CLIENT_SECRET` (or SKO aliases),
`GENAI_TOKEN_ENCRYPTION_KEY`, canonical `APP_URL` and gateway origin, and the
existing GCS configuration. Preserve the existing encryption key: legacy
encrypted records depend on it. Preserve `GENAI_CALLBACK_URL` for the legacy
flow; the new bridge uses its own default above, optionally overridden through
`STUDIO_GENAI_CALLBACK_URL`.

Native verified accounts upgrade through same-email central OAuth, an active
issuer/audience/subject-bound Studio session and secure SSO setup. Tokens and
native setup proofs remain encrypted server-side. Logout revokes pending setup
bindings before clearing native authentication. No native roles are assigned
from browser claims.

The canonical gateway `studio.js` / `studio.css` render the panel. App-scoped
Chat choices save/reload through the v2 document. The native LLM dispatcher
uses the selected central connection. Its audit remains available while the
native spending ledger does not charge again for centrally funded operations.
Native quota bypass applies only to the authenticated user's linked central
configuration; other users keep the existing app funding path. Existing direct
provider configurations remain available through the legacy runtime.

Anonymous Chat uses the central guest service. Its secure browser cookie is a
stable, resettable app/guest ID; clearing browser data can reset it. The central
status endpoint exposes the 200,000-token allowance. Failures never fall back
to a local provider key. SMTP status and explicit self-only test sending use
the registered central sender. The acceptance tests mock mail and model calls.

```sh
node --test test/*.test.js
```

The full 41-test suite passes, including the installed GCS v7 transport's local
HTTP emulator. Actual production binding, deployment, browser save/reload,
guest policy and SMTP delivery remain separate acceptance checks.
