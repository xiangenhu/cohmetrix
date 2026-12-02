# Studio login integration

The public entry uses the canonical Studio JavaScript and stylesheet at
`https://oauth.skoonline.org/sdk/studio.js` and `/sdk/studio.css`. The gateway
owns the login panel and production release. `public/js/studio-login.mjs` only
supplies the application name, language, verified route and lifecycle cleanup.
No copied Google button, logo, local common-login stylesheet or independent
dialog remains. Existing verified SMTP account forms remain beneath the panel.

Google sign-in uses the existing confidential client, exact callback, state,
S256 PKCE and encrypted durable store. Login readiness is independent of
`GENAI_ENABLED`; configuring authentication does not enable paid personal AI.
The encrypted local session retains the gateway proof receipt and its expiry
for later AI setup. SMTP sessions require the actual gateway's verified matching
registry response and use the same durable local opaque-session mechanism when
the client is configured. Existing owner namespaces remain canonical verified
email, preserving projects, quotas and personal AI records.

Required private deployment configuration: `PROXY_CLIENT_ID=neocohmetrix`,
`PROXY_CLIENT_SECRET`, `GENAI_ORIGIN=https://oauth.skoonline.org`,
`OAUTH_BASE_URL=https://oauth.skoonline.org`,
`GENAI_TOKEN_ENCRYPTION_KEY` (32 random bytes as 64 hex characters),
`GENAI_CALLBACK_URL=https://neocohmetrix.skoonline.org/api/ai/callback` and the
existing private GCS bucket. Register both `/api/auth/oauth/callback` and
`/api/ai/callback` against the exact HTTPS application origin.
`SUPER_ADMIN_EMAIL` recognizes the verified Studio administrator; preserve other
existing configuration and account ownership. Never publish credential values.

`GENAI_ENABLED` retains its separate personal text-AI meaning. The application
has no existing gateway Voice/TTS feature; linguistic voice metrics are text
analysis. No new voice feature or paid model call is part of this migration.

Local Google/SMTP logout deletes the durable opaque session. Failed storage
deletion leaves browser credentials intact with a retry message. Public U01
showcases and the single Studio footer are preserved. Unit/source checks and
deployment metadata do not establish actual authenticated U02 acceptance;
cross-application SSO remains U03.
