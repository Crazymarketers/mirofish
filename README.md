# ProveAndLaunch

A multi-tenant sales platform. Start with `CLAUDE.md`, then `docs/build-plan.md`.

```bash
cp .env.example .env.local   # fill in the keys; SEED_ADMIN_PASSWORD is the demo super admin's password
npm run db:up && npm run db:migrate && npm run db:seed
npm test                     # needs a local Postgres superuser at TEST_SUPERUSER_URL (default localhost:54329)
npm run dev
```

`db:up` needs a Postgres already running on this machine (Docker, Homebrew or a package). It connects as `LOCAL_SUPERUSER_URL` (default `postgres://postgres@<host from MIGRATION_DATABASE_URL>/postgres`) and refuses any other host.

## Deploy on Cloudflare

Next.js runs on Cloudflare Workers through OpenNext, with Supabase Postgres behind Hyperdrive.

```bash
npm run cf:preview   # build and run locally in workerd
npm run cf:deploy    # build and deploy
```

Staging and production, automatic migrations and the GitHub Actions pipeline are explained step by step in `docs/deploy.md`. How the Worker is put together is in `docs/build-plan.md` under "Hosting on Cloudflare".
