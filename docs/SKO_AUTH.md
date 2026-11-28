> Personal AI and confidential Google login are now available behind GENAI_ENABLED. See [Personal AI](PERSONAL_AI.md). The compatibility behavior below applies when that flag is false.

# SKO account integration

Updated 2026-11-28. Neo-CohMetrix defaults to https://oauth.skoonline.org
for Google login, token verification/logout, email registration and verification,
email/password login, and password recovery/change. Existing email-based storage
paths and administrator roles are preserved.

## Configuration

Set `OAUTH_BASE_URL=https://oauth.skoonline.org` in the app's deployed environment.
`OAUTH_BASE_URL` takes precedence over the older `OAUTH_GATEWAY_URL` variable.
If neither is set, the SKO origin is used. An explicitly configured older gateway
remains an override: change it when deploying this migration.

Allow the app's exact production callback (`https://YOUR_APP_HOST/app.html`)
and any explicit development callback in the gateway's legacy OAuth redirect
allowlist. This adapter uses the gateway's documented compatibility routes:
`/auth/google/login`, `/auth/userinfo`, `/auth/logout`, and `/user/*`.
It does not use the newer confidential-client OAuth start/token protocol.
No app secret is required for these existing compatibility endpoints.

Users sign in again after changing gateways. Local user/project identity continues
to use the existing verified email address. Gateway verification has a 15-second
timeout and refuses redirects. Logout clears the local verification cache even
when the upstream logout fails. Email account operations have the same timeout
and redirect policy.

## Scope and verification

This change moves account authentication to SKO. The existing app-managed
Anthropic/OpenAI/Azure generation adapters and credentials remain in place.
Personal AI linking, consented credential import, and the centrally hosted AI
settings interface are not implemented by this authentication migration.
GCS, SMTP account workflows, quota and analysis behavior retain their existing
configuration. No production credentials or provider requests are used in tests.

Run `node --test test/auth.test.js`. Tests cover gateway precedence, verification
cache reuse/invalidation, logout during an upstream outage, Google redirects,
and email-login routing. Before production rollout, verify an actual Google
sign-in and email sign-in using test accounts, and confirm that existing projects
remain associated with those accounts. Source tests do not prove deployment.
