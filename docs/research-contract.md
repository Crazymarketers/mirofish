# Research module contract

The app side of research: a business runs a brief past one of four research models and gets back one standard
`ResearchResult`, whichever engine ran it. Code: `modules/research`. Tables: `research.experiments`, `research.jobs`
(migration 0033). Tests: `tests/research`.

## Research models

| `modelType` | Shown to a business as | Engine (server and super admin only) |
| --- | --- | --- |
| `buyer_panel` | Buyer panel | TinyTroupe, once its service is live |
| `idea_test` | Idea test | Concordia (replaced Scenario simulation, 2026-12-04) |
| `social_reaction` | Social reaction | MiroFish engine |
| `market_simulation` | Market simulation | AgentSociety |

All four route to the mock engine today, except the Idea test, which goes to Concordia once `RESEARCH_CONCORDIA_URL` and
`ENGINE_SERVICE_TOKEN` are set (`modules/research/engine.ts`, `routeFor`). Engine names never reach a business:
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

## The Idea test (`modules/research/models/idea-test`)

Design: `docs/superpowers/specs/2026-12-04-idea-test-design.md`. Its own inputs (`IdeaTestInputsSchema`: problem, B2B or
B2C, proposed price and pricing model, 3 to 6 price points or 0.6×/1×/1.4×/2× derived, alternatives with "doing nothing"
always added, features, segments, 10 to 60 personas in threes for B2B, 3/6/12-month horizon) and its own results section
(`ResearchResult.ideaTest`: viability, pricing, best customers, barriers, switching, features, retention, sceptic
challenge, B2B buying group, product changes, validation scenarios, predictions for the learning loop). Cost:
`estimateIdeaTest` and `IDEA_TEST_PROFILE` for the shared research layer. Adapter: `adapters/concordia.ts`; scenario:
`engines/concordia/service/scenarios/idea_test.py`.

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

## Not built yet

Real HTTP engine adapters, research screens, charging research credits, and mapping `buyerProfile` onto prospect search
filters (the sales hand-off).
