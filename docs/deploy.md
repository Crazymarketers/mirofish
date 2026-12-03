# Deploying ProveAndLaunch

This guide is written so you can follow it without being a developer. Each step says where to click, what to
paste and how to tell it worked. Do the steps in order. Steps 1 to 6 set up **staging**. Step 7 moves
**production** onto the same automatic pipeline.

> **Where it runs.** The app runs on **Cloudflare Workers** and the database is **Supabase**. Those were the
> choices made on 1 and 2 December 2026, and production already runs there. This guide doesn't use Vercel.
> Workers needs password hashing in WebAssembly, and the app already does that. To move to Vercel, ask first:
> it means a new hosting account and moving the live site.

---

## How it fits together

```
 pull request ──► CI: lint · type check · unit tests · Playwright end-to-end tests
                     (all must pass before you merge)

 merge to main ──► CI again ──► one build ──► STAGING                       ──► PRODUCTION
                                              1. migrate staging database      (waits for your approval)
                                              2. deploy staging Worker         1. migrate production database
                                              3. check the site answers        2. deploy production Worker
                                                                               3. check the site answers
```

|                       | Staging                                                  | Production                                       |
|-----------------------|----------------------------------------------------------|--------------------------------------------------|
| Address               | https://proveandlaunch-staging.ajibola-2bb.workers.dev   | https://proveandlaunch.ajibola-2bb.workers.dev   |
| Cloudflare Worker     | `proveandlaunch-staging`                                 | `proveandlaunch`                                 |
| Supabase project      | `proveandlaunch-staging` (new)                           | `proveandlaunch`                                 |
| Hyperdrive            | `proveandlaunch-staging-db` (new)                        | `proveandlaunch-db`                              |
| GitHub environment    | `staging`                                                | `production` (requires your approval)            |
| Stripe                | test mode, its own webhook                               | test mode for now, its own webhook               |

**Twelve-Factor in one line:** the code is the same everywhere. Only the settings change between
environments, and settings never go in the code. Each setting lives in one of three places:

| Kind of setting | Where it lives | Examples |
|---|---|---|
| Plain settings (not secret) | `wrangler.jsonc` in the repo: production at the top, staging under `env.staging` | `APP_ENV`, `APP_URL`, `BREACHED_PASSWORD_CHECK` |
| The app's secrets | On each Worker in Cloudflare (Settings → Variables and Secrets) | `CONTEXT_SIGNING_KEY`, `MFA_ENCRYPTION_KEY`, `VAULT_ENCRYPTION_KEY`, `JOBS_SECRET`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STAFF_EMAIL_DOMAIN` |
| Deploy secrets (used by GitHub, never by the app) | GitHub → Settings → Environments → `staging` / `production` | `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `MIGRATION_DATABASE_URL`, `MIGRATION_DATABASE_CA` |

The full list with a sentence on each is in `.env.example`. On your own computer, the same names go in
`.env.local`, which is never committed.

---

## Step 1. Make the checks required before merging (5 minutes)

The checks already run on every pull request (`.github/workflows/ci.yml`). This step makes GitHub refuse a
merge while any of them is red.

1. Open https://github.com/Crazymarketers/proveandlaunch/settings/branches.
2. Click **Add classic branch protection rule** (or **Add rule**).
3. **Branch name pattern:** `main`.
4. Tick **Require status checks to pass before merging**, then search for and add both:
   - `Lint, types and unit tests`
   - `End-to-end tests (Playwright)`

   They only show up in the search after they've run once on a pull request. The pull request that adds this
   guide runs them.
5. Click **Create**.

**It worked if** the next pull request shows both checks, and the merge button stays grey until they pass.

---

## Step 2. Create the staging database in Supabase (10 minutes)

Staging gets its own database so tests and demos never touch real customer data. The Supabase free plan
allows two projects, and this is the second one.

1. Go to https://supabase.com/dashboard and click **New project**.
2. **Organization:** Crazymarketers's Org. **Name:** `proveandlaunch-staging`. **Region:** West US (Oregon),
   the same region as production. Click **Generate a password** and save it in your password manager as
   "Supabase staging postgres". Click **Create new project** and wait about 2 minutes.
3. Turn off the Data API: go to **Project Settings → Data API**, switch it **off** and save. The app never
   uses it, and turning it off closes a door.
4. Make two passwords in your password manager (24+ random characters, letters and digits only):
   "staging owner" and "staging app".
5. Open **SQL Editor → New query**. Paste the contents of `shared/db/supabase-setup.sql` from the repo.
   Replace `REPLACE_WITH_OWNER_PASSWORD` and `REPLACE_WITH_APP_PASSWORD` with the two passwords. Click **Run**.

   **It worked if** you see "Success. No rows returned".
6. Get the address: click **Connect** at the top of the project, choose **Session pooler**, and copy the URI.
   It looks like
   `postgresql://postgres.abcdefghijklmnop:[YOUR-PASSWORD]@aws-1-us-west-2.pooler.supabase.com:5432/postgres`.
   From it, write down two addresses in your password manager:
   - **Staging migration URL:** replace `postgres.` at the start with `proveandlaunch_owner.` and
     `[YOUR-PASSWORD]` with the staging owner password.
   - **Staging app URL:** the same, with `proveandlaunch_app.` and the staging app password.
7. Download the certificate: **Project Settings → Database → SSL Configuration → Download certificate**. You
   get a small `.crt` file. Open it in a text editor (TextEdit or Notepad). You'll paste its whole contents,
   including the `-----BEGIN CERTIFICATE-----` and `-----END CERTIFICATE-----` lines, in step 5.

You don't need to create any tables. The first deploy does that automatically.

---

## Step 3. Create the staging Worker in Cloudflare (10 minutes)

1. Go to https://dash.cloudflare.com, then **Workers & Pages → Create → Create Worker** (Hello World).
   **Name:** `proveandlaunch-staging`. Click **Deploy**. The first real deploy replaces the placeholder.
2. Open the Worker and go to **Settings → Variables and Secrets**. Add each of these as type **Secret**:

   | Name | Value |
   |---|---|
   | `CONTEXT_SIGNING_KEY` | a new random key (see below). **Also save it**: GitHub needs the same value in step 5 |
   | `MFA_ENCRYPTION_KEY` | a new random key |
   | `VAULT_ENCRYPTION_KEY` | a new random key, different from the one above |
   | `JOBS_SECRET` | a new random key |
   | `STAFF_EMAIL_DOMAIN` | `baaraku.io` |
   | `SETUP_TOKEN` | a new random key (used once to create the staging super admin, then deleted) |
   | `STRIPE_SECRET_KEY` | your Stripe **test** key (`sk_test_…`). The same one as production is fine while both are in test mode |
   | `STRIPE_WEBHOOK_SECRET` | from step 6 |

   **A new random key:** on a Mac, open Terminal and run `openssl rand -base64 32`. Each run prints a new key.
   Never reuse production's keys on staging.
3. Don't set `APP_ENV`, `APP_URL` or `BREACHED_PASSWORD_CHECK` here. They come from `wrangler.jsonc`.

---

## Step 4. Create the staging Hyperdrive (5 minutes)

Hyperdrive is the connection pool between the Worker and the database.

1. In Cloudflare, go to **Storage & Databases → Hyperdrive → Create configuration**.
2. **Name:** `proveandlaunch-staging-db`. Paste the **staging app URL** from step 2 as the connection string.
3. Under caching, turn caching **off**. The app sets a per-request security context, and caching would break
   it. Click **Create**.
4. Copy the configuration **ID** (32 letters and digits).
5. Send the ID to Claude in the project, or replace `STAGING_HYPERDRIVE_ID` in `wrangler.jsonc` with it in a
   pull request. Until it's there, the staging deploy is skipped with a note.

---

## Step 5. Give GitHub what it needs to deploy staging (10 minutes)

1. Make a Cloudflare API token: https://dash.cloudflare.com/profile/api-tokens → **Create Token → Create
   Custom Token**. **Name:** `GitHub deploy`. Add these permissions:
   - Account → **Workers Scripts** → Edit
   - Account → **Hyperdrive** → Edit
   - Account → **Account Settings** → Read
   - User → **User Details** → Read
   - User → **Memberships** → Read

   Set **Account Resources** to your account. Click **Continue to summary → Create Token** and copy the token
   (it's shown once).
2. Find your Account ID: Cloudflare → **Workers & Pages**, it's on the right of the overview page. Copy it.
3. Open https://github.com/Crazymarketers/proveandlaunch/settings/environments → **New environment** →
   name it `staging` → **Configure environment**.
4. Under **Environment secrets**, click **Add environment secret** for each:

   | Name | Value |
   |---|---|
   | `CLOUDFLARE_API_TOKEN` | the token from 1 |
   | `CLOUDFLARE_ACCOUNT_ID` | the Account ID |
   | `MIGRATION_DATABASE_URL` | the **staging migration URL** from step 2 |
   | `MIGRATION_DATABASE_CA` | the whole contents of the certificate file from step 2 |
   | `CONTEXT_SIGNING_KEY` | exactly the same value you gave the staging Worker in step 3 |

   `CONTEXT_SIGNING_KEY` is stored in the database too, and the two copies must match. The deploy writes it to
   the database each time, so whenever you change it on the Worker, change it here as well.

---

## Step 6. Stripe webhook for staging (5 minutes)

1. In Stripe (test mode), go to **Developers → Webhooks → Add endpoint**.
2. **Endpoint URL:** `https://proveandlaunch-staging.ajibola-2bb.workers.dev/api/stripe/webhook`.
3. Select the same 8 events as production: `checkout.session.completed`,
   `checkout.session.async_payment_succeeded`, `customer.subscription.deleted`, `invoice.finalized`,
   `invoice.paid`, `invoice.payment_failed`, `invoice.updated`, `invoice.voided`.
4. Click **Add endpoint**, then reveal the **Signing secret** (`whsec_…`) and add it to the staging Worker as
   `STRIPE_WEBHOOK_SECRET` (step 3).

### First staging deploy

Once steps 2 to 6 are done (and the Hyperdrive ID is in `wrangler.jsonc`), go to **GitHub → Actions → Deploy
→ Run workflow** on `main`, or just merge anything to main. Then:

- **It worked if** the run's **staging** box is green and opening the staging address shows the sign-in page.
- Create the staging super admin at `https://proveandlaunch-staging.ajibola-2bb.workers.dev/setup` with the
  `SETUP_TOKEN` from step 3. Then delete `SETUP_TOKEN` from the staging Worker.
- The **production** box will say "not set up yet" until step 7. That's expected: production keeps deploying
  the way it does today.

---

## Step 7. Move production onto the pipeline (15 minutes)

Today, production deploys through **Workers Builds** (Cloudflare builds every push to main) and migrations are
run by hand in the Supabase SQL editor. This step makes production deploy from GitHub too, after staging passes
and after you click **Approve**, with migrations run automatically first.

Do these together, in this order, so production is never deployed twice or ahead of its migrations:

1. **Give the production owner role a password.** It has none today, so nothing can sign in as it. In the
   production Supabase project, open the **SQL Editor** and run
   `alter role proveandlaunch_owner password 'NEW-LONG-RANDOM-PASSWORD';`
   with a new password from your password manager ("production owner").
2. **Build the production migration URL** the same way as step 2.6, from the production project's Session
   pooler URI: `postgresql://proveandlaunch_owner.<production project ref>:<production owner password>@aws-1-us-west-2.pooler.supabase.com:5432/postgres`.
   Download the production project's certificate as in step 2.7.
3. **Create the `production` environment in GitHub** (Settings → Environments → New environment →
   `production`):
   - Tick **Required reviewers** and add yourself. This is the approval gate: every production deploy waits
     for your click. (GitHub offers this on free accounts only while the repository is public. If you make the
     repository private, it needs a GitHub Enterprise plan, and production would then deploy right after staging
     with no click.)
   - Under **Deployment branches and tags**, choose **Selected branches** and add `main`.
   - Add the secrets `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `MIGRATION_DATABASE_URL` (production)
     and `MIGRATION_DATABASE_CA` (production certificate).
   - **Don't** add `CONTEXT_SIGNING_KEY` for production. It's already in the production database, and nobody
     has a copy of it outside Cloudflare. Leaving it out tells the deploy not to touch it.
4. **Turn off Workers Builds:** Cloudflare → Workers & Pages → `proveandlaunch` → **Settings → Build** →
   **Disconnect**. From now on, GitHub deploys production.

**It worked if** the next merge to main runs CI, then staging, then shows **production: Waiting for review**.
Click **Review deployments → Approve and deploy**. The production box turns green and the site still loads.

---

## Every day after setup

- **Make a change:** open a pull request. CI runs, then you merge when it's green.
- **After the merge:** staging updates by itself within about 10 minutes. Try the change on the staging
  address.
- **Ship it:** if the change includes a new file in `shared/db/migrations/`, first run **Actions → Backup → Run workflow** and wait for it to go green. Then go to GitHub → Actions → the Deploy run → **Review deployments → Approve and deploy**. If you
  don't approve, production stays as it is. A newer merge replaces the waiting run.
- **Database changes** ride along. Each deploy applies any new files in `shared/db/migrations/` before the new
  code goes live, staging first. Files that were already applied are skipped. Two deploys never migrate at the
  same moment.

### If something goes wrong

- **A check fails on a pull request:** don't merge. Open the failed check to see which test broke. For the
  Playwright tests, the run's **Summary** has an `e2e-report` download with screenshots.
- **Staging fails after a merge:** production isn't touched, because it only runs after staging passes. Fix
  forward with a new pull request.
- **Production is broken after a deploy:** Cloudflare → `proveandlaunch` → **Deployments** → pick the
  previous version → **Rollback**. This puts the old code back in seconds. Database changes aren't undone, which
  is why migrations must follow the rule below.
- **A migration fails:** that file is rolled back completely, nothing after it runs, and the Worker isn't
  deployed. The old version keeps serving. The error is in the run's "Migrate the database" step.

### Safe migrations (for whoever writes them)

The database is migrated **before** the new code goes live, so for a minute the **old** code runs against the
**new** schema. Every migration must keep the previous release working:

- Adding a table, a column with a default, or an index is fine.
- To rename or remove something, use two releases. First add the new thing and ship code that uses it. Then
  remove the old one in a later release.
- Never edit a migration file that has already shipped. Add a new one.
- Every new tenant table still needs `tenant_id`, row-level security and the tests (see `CLAUDE.md`).

---

## Reference

- **Workflows:** `.github/workflows/ci.yml` (pull request checks, also run before every deploy),
  `deploy.yml` (main → build → staging → production) and `deploy-environment.yml` (one environment: migrate,
  deploy, smoke test).
- **Migrations:** `npm run db:migrate` reads `MIGRATION_DATABASE_URL`, plus `MIGRATION_DATABASE_CA` for a
  remote database. It refuses a remote database without a certificate check, takes a lock so overlapping runs
  wait their turn, and runs each file in its own transaction.
- **Run the checks yourself:** `npm run lint`, `npm run typecheck`, `npm test` and `npm run e2e`. The tests need
  a local Postgres at `TEST_SUPERUSER_URL` (default `localhost:54329`).
- **Manual deploy from a computer (emergency only):** `npm run cf:build`, then `npx opennextjs-cloudflare deploy --env staging`
  (staging) or `npx opennextjs-cloudflare deploy` (production). Run `npm run db:migrate` against that
  environment first.
- **Adding a binding or plain setting:** add it at the top of `wrangler.jsonc` **and** under `env.staging`.
  Wrangler doesn't copy bindings into an environment.
