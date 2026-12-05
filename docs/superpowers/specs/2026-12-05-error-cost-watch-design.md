# Error and cost watch: design

Date: 2026-12-05 · Status: waiting for Ajibola's approval · Repo: Crazymarketers/proveandlaunch

## Why

Ajibola wants the platform to look after itself: when something breaks it gets written down and either fixed by Claude or flagged to them, and running costs stay low and visible. They are not technical, so the system must explain problems in plain words and only ask them for things only they can do (accounts, keys, money, approvals).

## Goals

1. Every error in the app, the 5-minute background job and the research engines lands in **one problem list**, grouped so a repeat error is one problem with a count, not a thousand rows.
2. Each problem is sorted into **Claude can fix** (a code bug), **Needs you** (missing key, expired account, billing, provider outage) or **Just watch** (a one-off blip).
3. **Once a day Claude checks the list**, fixes code problems and opens a pull request for each. Ajibola approves every merge. Nothing goes live on its own.
4. **Costs are tracked against monthly budgets** for each cost line, with a warning at 80%, an alert at 100% and an alert on a sudden spike.
5. **Savings are suggested**, with the money they would save, and made as pull requests where they are code changes.

## Non-goals

- No automatic deploys, merges, or changes to any account (Cloudflare, Supabase, Stripe, providers).
- No new paid tools. Everything uses what's already paid for or free tiers.
- No new screens outside the design. The problem list and costs go on the existing super admin **Health** page.

## Anti-goals (would count as failure even if it works)

- Personal data, business names, keys or tokens leaving the app in an error report, a pull request or Slack.
- Error details posted publicly. **The repo is public**, so problems never go into GitHub issues.
- Alert noise: the same problem alerting again and again, or Claude opening many small PRs a day.
- The watcher itself making things worse (for example writing an error to the database when the database is the problem and failing again).

## Approaches considered

| Approach | Trade-off | Picked? |
|---|---|---|
| A. Problem list inside the app + daily scheduled Claude check on Ajibola's Claude plan | Private, no extra cost, fixes arrive as PRs once a day. Urgent problems still alert at once. | **Yes** (Ajibola chose daily) |
| B. GitHub issues + Claude GitHub Action that fixes on each new issue | Very hands-off, but the repo is public so error details would be public; also needs a paid Anthropic API key. | No |
| C. Sentry only, Ajibola reads it and asks Claude | Least work to build, but nothing gets fixed or queued without Ajibola, and no cost watch. | No (Sentry stays as a second record) |

## Design

### 1. Capturing problems (new `ops` module, platform tables)

- **App errors:** Next.js `onRequestError` hook (PR 16 adds it for Sentry) also records a problem.
- **Background job:** each step in `/api/jobs/run` that already logs a failure also records a problem; plus the existing failed jobs, failed events, provider incidents and research runs that failed.
- **Browser errors:** the console and app error screens send a short, rate-limited report.
- **Research engines:** run failures already come back through the research job runner; those become problems. When engines are hosted, their health check failures too.
- **Grouping:** a fingerprint of error type + cleaned message + where in the code it happened. One row per fingerprint with first seen, last seen, count, and which part of the app.
- **Cleaning before storing:** emails, phone numbers, tokens/keys, query strings and numbers that look like ids are replaced. Business is stored as an id only, never a name. No request bodies.
- **Fail-safe:** recording never throws; if the database write fails it falls back to the log line and Sentry.

Tables (platform-only, reached through `withPlatform()`, audit-logged when a person changes status): `ops.problems`, `ops.cost_snapshots`, `ops.budgets`. Migration takes the next free number after the research batch (0045 unless that changes).

### 2. Sorting problems

Rules first: missing setting / bad key / provider says unauthorised / out of credits / card failed → **Needs you**, with one plain sentence on what to do. Network timeouts seen once → **Just watch** (promoted if they repeat 5+ times a day). Everything else → **Claude can fix**. The daily check can re-sort.

### 3. Daily Claude check

- A scheduled Claude task (cloud, on Ajibola's Claude plan, ~7 AM Chicago).
- Reads the cleaned problem list through a narrow, read-mostly endpoint protected by its own token (`WATCH_FEED_TOKEN`), which only returns cleaned fields and can only write back "fix PR opened" or "looked, not a bug".
- For each new **Claude can fix** problem: writes a failing test, fixes it, runs tests, opens a PR. **At most 3 PRs a day**, most frequent problems first.
- Also reads the cost report and opens at most 1 savings PR a day, or writes a suggestion.
- Ajibola gets GitHub's normal email for each PR, plus a daily summary in Slack once Slack is connected.

### 4. Urgent alerts (no waiting for the daily check)

Through the existing Slack alert sender: site down (uptime check from PR 16), a new problem hitting 50+ times in an hour, a budget passed, or today's spend over 3 times the 7-day average.

### 5. Cost watch

Once a day the background job saves a snapshot per cost line:

| Cost line | Where the number comes from | Needs |
|---|---|---|
| Cloudflare Workers (requests, CPU) | Cloudflare analytics API | read-only Cloudflare token (free) |
| R2 storage | Cloudflare analytics API | same token |
| Supabase database size vs 500 MB free limit | asked of the database itself | nothing |
| AI tokens (research, call summaries, assistant) | the app's own records; call summaries and the assistant need token logging added | nothing |
| Data providers (Apollo, Lusha, Treg, TheirStack) | existing lookup cost records + synced credit balances | nothing |
| Calls and texts (Telnyx) | existing usage records | nothing |

Budgets are set by the super admin on the Health page. Suggested starting budgets (Ajibola can change): Cloudflare $10/month, AI $50, each data provider at its plan's monthly credits, Telnyx $25, Supabase warn at 400 MB.

Savings the system looks for: cache misses that cost provider credits, repeated identical AI calls, the 5-minute job doing heavy work when nothing is due, slow or oversized database queries, storage without a clean-up rule, and Supabase nearing its limit (with the cost of the next plan up).

### 6. Health page additions (existing screen, existing design)

Two sections: **Problems** (Needs you first, then open, with plain-language summary, count, status, PR link) and **Costs this month** (each line vs budget). All five states, super admin only, `assertCan()` on the server.

## What Ajibola needs to do (all free)

1. Create a Slack incoming webhook (already owed), so urgent alerts and the daily summary reach them.
2. Create a read-only Cloudflare API token for analytics and add it as a Worker secret (Claude can walk them through it in their browser).
3. Approve letting the daily Claude check reach the live site from the cloud environment.
4. Approve each fix PR, as now.

Cost: no new subscriptions. The daily check uses Claude plan limits (roughly one working session a day).

## Left to the builder

Exact fingerprint rules, cleaning patterns, table columns, the feed endpoint shape, spike thresholds and how the Health page sections lay out within the existing design.
