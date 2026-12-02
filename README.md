# ProveAndLaunch

A multi-tenant sales platform. Start with `CLAUDE.md`, then `docs/build-plan.md`.

```bash
npm run db:up && npm run db:migrate && npm run db:seed
npm test
npm run dev
```

## Deploy on Cloudflare

Next.js runs on Cloudflare Workers through OpenNext, with Supabase Postgres behind Hyperdrive.

```bash
npm run cf:preview   # build and run locally in workerd
npm run cf:deploy    # build and deploy
```

Setup (Hyperdrive, secrets, the Stripe webhook) is in `docs/build-plan.md` under "Hosting on Cloudflare".
