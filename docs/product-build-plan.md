
## ProveAndLaunch Build Plan

One platform: test the idea → find the real buyers → run the ads → sell → learn → test again.

### 1. Who uses it
- Super admin (you): sees every client business, all third-party integrations (TheirStack, Treg, Apollo, Lusha, Meta, Google), billing and system health.
- Business owner: sees both research and sales for their own business only.
- CMO / strategy lead: sees research, idea tests, ad tests, campaigns and approves all ad copy. Cannot see sales screens.
- Sales staff: see only their leads, pipeline, meetings, calls, emails and texts. Cannot see research or campaigns.
- Sales activity still feeds the shared learning database, so research gets smarter without anyone crossing roles.

### 2. Code structure

A modular monolith: one codebase and one deployment, split into independent modules. It's simpler to build and secure than microservices, and any module can be split out later.

apps/  web/                 # Next.js front end (role-based dashboards)  api/                 # Back end entry pointmodules/  identity/            # login, tenants, roles, permissions  research/            # Idea model, simulations, verdicts  ads/                 # Ad tests, copy generation, approval, publishing  sales/               # leads, pipeline, meetings, call/email/SMS logs  integrations/        # Apollo, Lusha, TheirStack, Treg, Meta, Google  learning/            # feedback loop: outcomes → better predictions  billing/             # plans, credits, Stripe  admin/               # super admin consoleshared/  events/              # event bus contracts  db/                  # schema, migrations, row-level security  security/            # auth middleware, audit log, encryption

Each module owns its own tables, its own API routes and its own UI screens. Modules never read another module's tables.

### 3. How modules talk

Through an event bus: one module announces something happened, others listen.
- idea.tested → sales builds a prospect list; ads drafts copy.
- ad.copy.drafted → CMO gets an approval task.
- ad.approved → ads publishes to Meta/Google.
- lead.created (from ads or prospect list) → appears in sales pipeline.
- call.logged, email.replied, deal.won, deal.lost → learning updates the simulation.
- ad.results.synced → learning compares prediction vs reality.

If one module fails, the others keep running and catch up from the queue.

### 4. Build order

Phase 1: Foundation (build first, everything depends on it)
- Database with a tenant_id on every table and row-level security.
- Login (email + MFA), organizations, invitations.
- Roles and permissions: super admin, owner, CMO, sales.
- Audit log of every sensitive action.
- Super admin console: create/suspend businesses.

Phase 2: Idea testing 6. Idea input form and audience setup. 7. Simulation engine and persona generation. 8. Verdict screen: score, reasons, objections, suggestions. 9. Saved history of tests per business.

Phase 3: Integrations layer (super admin only) 10. Secure key vault for API credentials. 11. Connectors: Apollo, Lusha, TheirStack, Treg. 12. Scheduled data pulls, rate limits, credit tracking.

Phase 4: Sales 13. Prospect list built from a winning idea test. 14. Lead pipeline and contact records. 15. Meetings, call notes, email and SMS logging. 16. Sales dashboard.

Phase 5: Ads 17. Ad upload and A/B simulation. 18. Copy generation per segment, using idea results and sales language. 19. CMO approval workflow. 20. Meta and Google publishing plus results sync. 21. Leads from ads flow into sales.

Phase 6: Learning loop 22. Store every prediction alongside real outcomes. 23. Re-weight personas per business from real calls, replies and ad results. 24. Accuracy score shown to the CMO.

Phase 7: Billing and launch 25. Plans, credits, Stripe checkout. 26. Security review and penetration test. 27. Pilot with 3–5 revenue businesses.

### 5. Security
- Tenant isolation: row-level security in the database, so one business can never query another's data, even if the app code has a bug.
- Permissions checked on the server, never just hidden in the UI. Every API call verifies tenant + role.
- Nobody can change their own role. Only the owner assigns CMO/sales; only you assign owners. All changes go in the audit log.
- Secrets: integration keys live in a vault, server-side only, never sent to the browser. Clients never see them.
- Encryption in transit (HTTPS) and at rest.
- MFA required for super admin, owners and CMOs.
- Rate limiting, bot protection and input validation on every endpoint.
- Proprietary data: each business's learning data stays inside its tenant; cross-client learning only from anonymized aggregates, if at all.
- Monitoring: alerts on unusual logins, mass exports or failed permission checks.
- Backups daily, tested restores.

### 6. Suggested stack
- Front end: Next.js + TypeScript + Tailwind.
- Back end: Node/TypeScript API inside the same repo.
- Database: Postgres (e.g. Supabase) with row-level security.
- Queue/events: Inngest or a Postgres-backed job queue.
- Auth: Supabase Auth or Clerk with MFA.
- Payments: Stripe.
- Hosting: Cloudflare Workers (web, via OpenNext) + Supabase Postgres through Hyperdrive.

### 7. Open questions
- Does the business owner also approve ad spend budgets?
- Can one person hold two roles in a small business?
- Should cross-client learning exist, or is each business fully separate?
- Pricing: per seat, per test, or per business?
