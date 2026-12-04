# Research module contract

The app side of research: a business runs a brief past one of four research models and gets back one standard
`ResearchResult`, whichever engine ran it. Code: `modules/research`. Tables: `research.experiments`, `research.jobs`
(migration 0033). Tests: `tests/research`.

## Research models

| `modelType` | Shown to a business as | Engine (server and super admin only) |
| --- | --- | --- |
| `buyer_panel` | Buyer panel | TinyTroupe, once its service is live |
| `scenario_simulation` | Scenario simulation | Concordia |
| `social_reaction` | Social reaction | MiroFish engine |
| `market_simulation` | Market simulation | AgentSociety |
| `ad_test` | Ad test | TinyTroupe (`modules/research/adapters/tinytroupe.ts`) when `RESEARCH_TINYTROUPE_URL` and `ENGINE_SERVICE_TOKEN` are set, else the mock |

All four route to the mock engine today (`modules/research/engine.ts`, `ROUTES`). Engine names never reach a business:
`getResults` returns `businessView()`, which drops `engine`, `engineCommit`, `llmModel` and `cost` from the run metadata.

## What screens call (`modules/research/index.ts`)

Every call takes the signed-in `Actor` (the business comes from the actor, never from the caller), checks
`research.workspace` (owners and CMOs) on the server, and runs inside that business's row-level security.

- `createExperiment(actor, meta, { modelType, brief, audience, inputs })` → `{ experimentId }`, saved as `draft`.
- `run(actor, meta, experimentId)` → queues a background job and returns at once. Up to `MAX_ACTIVE` (3) runs per business.
- `getStatus(actor, experimentId)` → `{ status, label, percent, error }`. Statuses: `draft`, `queued`, `building_personas`,
  `individual_evaluation`, `group_discussion`, `adversarial_review`, `interviews`, `synthesising`, `complete`, `failed`,
  `cancelled`. Never moves backwards.
- `getResults(actor, experimentId)` → the standard result (business view), once `complete`.
- `cancel(actor, meta, experimentId)` → `cancelled`; the engine is told to stop in the background.
- `listExperiments(actor)`, `buyerProfileFor(q, experimentId)` (for the sales hand-off), `runDetailsForConsole(superAdmin, id)`.

Events: `research.experiment_created`, `_queued`, `_completed`, `_failed`, `_cancelled`. No brief, audience or result
text in any payload or audit entry.

## What an engine adapter implements (`modules/research/contract.ts`)

`ResearchEngine`: `createExperiment(tenantId, modelType, brief, audience, inputs)`, `run(ref)`, `getStatus(ref)`,
`getResults(ref)`, `cancel(ref)`, where `ref = { tenantId, experimentId }`. An engine answers `EngineNotFound` when the
business doesn't match. Only `runResearchJobs()` (the scheduled job, `/api/jobs/run`) calls an engine.

To add an engine: write the adapter in `modules/research/adapters/`, add it to `ENGINE_FACTORIES`, and point its model in
`ROUTES`. `tests/research/engine-contract.test.ts` then runs it through a full experiment for every model it supports and
checks it returns a valid `ResearchResult`. An HTTP adapter maps onto the engine services' contract: `POST /runs`
(createExperiment + run), `GET /runs/{id}` with the tenant header (getStatus, getResults).

## The standard ResearchResult (`modules/research/types.ts`)

Checked with `ResearchResultSchema` before anything is stored; an invalid answer fails the run.

- `verdict` (one sentence), `confidence` { level: low | medium | high, reasons }
- `scores` per option (or per segment when there are no options)
- `personaReactions`: summary, first reaction, final stance and position, quote, objections
- `themes` and `objections`, ranked 1, 2, 3... by severity then frequency
- `segments`: best and worst, with why
- `recommendations`, ranked by expected impact
- `suggestedTests`: method, hypothesis, success metric, effort
- `buyerProfile`: industries, company size, locations, job titles, signals (for prospect search)
- `evidence`: sources with http(s) links only
- `runMetadata`: model, engine, engine commit, LLM model, persona count, rounds, tokens, cost, duration

## Ad test (`ad_test`)

Design: `docs/superpowers/specs/2026-12-04-ad-test-design.md`. Plan: `docs/superpowers/plans/2026-12-04-ad-test.md`.

- Inputs (`AdTestInputsSchema`): goal (`clicks | sign_ups | purchases`), 2 to 20 ads (image, video script or text;
  headline, body, offer, CTA, script, `imageAssetId`), optional brand and up to 5 competitor notes, up to 6 segments,
  10 to 50 personas (or the shared layer's approved `personas` records), groups of 4 to 6, 1 to 3 discussion rounds.
- Images: `uploadAdImage(actor, meta, { bytes })` → `assetId`. PNG, JPEG or WebP by magic bytes, 1.5 MB each, 200 MB
  per business, encrypted with the business's key, stored in the private R2 bucket (binding `AD_IMAGES`) or, without
  it, in `research.ad_assets` (local and tests). Deleted 90 days after last use (`purgeAdImages`, on the cron).
  `createExperiment` refuses an image id that isn't the business's own.
- Cost: `estimateAdTest(inputs, plan) → { llmCalls, tokens }` (`modules/research/ad-test.ts`) for the shared research
  layer to price, hold and refund. The engine run is capped at those tokens (`limits.max_tokens`).
- Guard: ad text, brand and competitor notes are neutralised before they leave (`ad-guard.ts`) and fenced again by the
  scenario; rewrites that add links, emails, phone numbers, tags or instructions are dropped.
- Result: the standard ResearchResult plus `adTest` (ranked ads with seven dimensions, strengths, weaknesses, top
  objections and movement in discussion; segment differences; up to 3 rewrites; a shortlist of 2 to 3). Overall
  scores and ranks are recomputed on our side from the per-dimension scores with `GOAL_WEIGHTS`.
- Engine side: `engines/tinytroupe/service/scenarios/ad_test` (scenario `ad_test`).

## Not built yet

Real HTTP engine adapters, research screens, charging research credits, and mapping `buyerProfile` onto prospect search
filters (the sales hand-off).
