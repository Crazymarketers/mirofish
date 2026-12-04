# Security review, end to end: OWASP ASVS Level 2

**Date:** 4 December 2026
**Scope:** `main` at `720b50b` (everything through PR #28, integrations 17–27), as deployed to the Cloudflare Worker with Supabase on migration 0030. Carries forward the open findings of the 2 December audit (`docs/security-audit.md`, PR #12).
**Method:** read the auth, session, permission, tenant, webhook, AI and job code; migrated a fresh database and checked every table's row-level security, policies, grants and security-definer functions; read the live site's headers and public endpoints without signing in or changing anything; `npm audit`; full test suite. Integrations stayed switched off.

## Result

| Area | Result | Evidence |
|---|---|---|
| Tenant isolation, all 80 tables (incl. the 29 from PRs 17–28) | **Pass** | Every table in every app schema has RLS on and forced. Tables with no policy have no grant for the app role. No `using (true)`. New test `tests/db/security-hardening.test.ts` fails if any table with a `tenant_id` lacks a policy pinned to `current_tenant()`/`is_platform()`, so future tables are covered. |
| Database role | **Pass** | `proveandlaunch_app`: not superuser, not BYPASSRLS, owns nothing. All security-definer functions pin `search_path`; only `app.ctx()` is executable by PUBLIC and it only verifies the HMAC-signed context. |
| Salesperson sees only own leads (M6) | **Fixed** | Was app code only. Migration 0031 adds RESTRICTIVE policies for the sales role on leads, activities, AI suggestions, meetings, calls, recordings, texts, phone logins, notifications and dials. "Already a lead" answered by `sales.contact_has_lead()` without showing the lead. 8 new tests. |
| A business changing its own status or plan in the database | **Fixed** (new) | Members could update any column of their own `identity.tenants` row under RLS. Trigger now allows only owners, blocks status, suspension, deletion, products and slug, and allows a plan change only to a real plan with that plan's seats. 8 new tests. |
| Login lockout used to keep people out (M2) | **Fixed** | 5 wrong passwords now lock that email only from the address that failed; 20 per address; 50 from many addresses locks the email everywhere. Tests updated and added. |
| Sign-up reveals existing accounts (M3) | **Fixed** | Sign-up always moves to "check your email". The account holder gets a "you already have an account" email; that sign-up can never be verified. Test added. |
| Authentication and MFA | **Pass** | Argon2id (WASM), 12+ chars, breached-password check, uniform answers and dummy hashing, TOTP encrypted with its own key, step replay blocked, MFA required for super admin and owners, new session after MFA. |
| Sessions | **Pass** (M1 open) | `__Host-` cookie, HTTP-only, Secure, SameSite=Lax, 30 min idle, 8 h absolute, role re-read each request. M1 "sign out everywhere" for yourself still needs a canvas addition. |
| Role permissions (super admin, owner, sales) | **Pass** | `requireActor()` on every signed-in action, `assertCan()` again in modules, no self role change; now also enforced by RLS for reps. |
| Secrets and encryption at rest | **Pass** | Worker secrets; vault, connections, MFA and recordings each have their own AES-256-GCM key; recordings and texts use a per-business key (HKDF) with AAD. No secrets in the repo (scanned). |
| Webhook signatures and replay | **Pass**, hardened | Stripe (SDK signature, 5 min), Resend/Svix and Telnyx Ed25519 (5 min window), Saleshandy secret header on a secret address, RingCentral/calendar per-person tokens, each event claimed once. Hardened: bodies are now refused past the cap while streaming instead of after being read in full (`shared/security/body.ts`, 4 tests). |
| Input validation and injection | **Pass** | zod on every command, parameterised SQL, fixed column maps for dynamic updates, CSV formula guard, React escaping. |
| AI prompt-injection guard | **Pass** | Business's own data only inside RLS (now also per rep), contact details never sent, sources fenced and cleaned, answers checked for sources and unknown links, emails and phones; nothing sent without the rep's approval. |
| Rate limits and edge protections | **Partly** | App limits on sign-in, sign-up, reset, setup, opt-out, AI. Workers Rate Limiting bindings and `/api/health` are in PR #16, not merged. |
| Security headers and CSP (live) | **Pass** | Live `/sign-in`: nonce CSP with `strict-dynamic`, `frame-ancestors 'none'`, HSTS preload, nosniff, X-Frame-Options DENY, Referrer-Policy, Permissions-Policy, COOP. `/api/jobs/run` 401 without the secret; Stripe webhook refuses unsigned posts; `/setup` 404 (done). `style-src 'unsafe-inline'` remains (L3). |
| Dependencies | **Pass** with note | `standardwebhooks` pinned to 1.4.2 (drops the vulnerable `@stablelib/ed25519`; not used by our code). Left: `uuid` inside `@telnyx/webrtc` (moderate, only v3/v5/v6 with a buffer are affected; the bundle uses v4). Fix needs a breaking Telnyx downgrade, so not taken. |
| Logging without PII | **Pass** | Structured JSON logs; no emails, phones, codes or tokens logged in production (mail bodies print only outside production). |
| Alerting | **Fail until set** | `ALERT_SLACK_WEBHOOK_URL` not set on the Worker; Sentry DSN (PR #16) not set. |
| Backups (H2) | **Fail** | Supabase free plan has no restorable backups. PR #16 has the nightly encrypted backup job; it needs the R2 bucket and secrets. |
| 5-minute job error | **Fixed** (confirm after deploy) | Cause: the per-request `pg` pool had no `error` listener, so an idle connection closed by Hyperdrive/the runtime threw inside `CloudflareSocket._listen` as an unhandled rejection; the scheduled run also left its pool to a 25-second timer. Pool now logs a warning on `error`, and the scheduled run reads the answer and closes its connections before it ends. |

## Still open (low)

| # | Finding | Why not fixed now |
|---|---|---|
| M1 | No self-service "sign out everywhere" | Needs a screen on the canvas first. |
| M4 | Public deletion requests not confirmed by email link | Needs platform email (Resend) live; otherwise nobody could ask for deletion. Do it with the Resend go-live. |
| L1 | Breached-password check fails open (now logged as structured JSON) | Raising a console alert from identity would cross a module boundary; revisit with Sentry. |
| L2 | Recovery codes unsalted SHA-256 | Low risk (only after the password); changing the hash needs a code re-issue. |
| L3 | `style-src 'unsafe-inline'` | Many React style attributes. |
| L4 | No "MFA turned on" email | Needs platform email live. |
| L5 | Cookie still named `__Host-mf_session` | Harmless. |

## What the person must do

1. Apply migration `0031_security_hardening.sql` in the Supabase SQL editor as `proveandlaunch_owner`, after a backup (snapshot schema like `backup_20261204`), **before** merging this PR (the code calls the new functions).
2. Backups: merge PR #16 and set up R2 + the six GitHub secrets, or move Supabase to Pro.
3. Alerting: set `ALERT_SLACK_WEBHOOK_URL` and `SENTRY_DSN` as Worker secrets.
4. Cloudflare dashboard: Security → Bots, turn on Bot Fight Mode; Security → WAF, add a rate-limiting rule for `/sign-in`, `/staff-sign-in`, `/sign-up` and `/opt-out` (free plan allows one rule); keep "Always Use HTTPS" on.
5. Supabase dashboard: Authentication is unused, so leave it; Database → Network Restrictions, allow only Hyperdrive/Cloudflare if your plan offers it; turn off the Data API (PostgREST) if it's on, since the app never uses it; make sure the `anon` and `authenticated` roles have no grants on the app schemas.
6. After deploy, watch two or three cron runs in Workers Logs and confirm the `unhandledRejection at CloudflareSocket._listen` line is gone.
