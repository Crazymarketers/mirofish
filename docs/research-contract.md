# Research module contract

The app side of research: a business runs a brief past one of four research models and gets back one standard
`ResearchResult`, whichever engine ran it. Code: `modules/research`. Tables: `research.experiments`, `research.jobs`
(migration 0033). Tests: `tests/research`.

## Research models

| `modelType` | Shown to a business as | Engine (server and super admin only) |
| --- | --- | --- |
| `buyer_panel` | Buyer panel | TinyTroupe, once its service is live |
| `scenario_simulation` | Scenario simulation | Concordia |
| `reaction` | Reaction | MiroFish engine (`mirofish` adapter) |
| `market` | Market | AgentSociety 2 (`agentsociety` adapter) |

`routeFor()` in `modules/research/engine.ts` picks the engine for a new run. Reaction and Market go to their engine
service once `RESEARCH_MIROFISH_URL` / `RESEARCH_AGENTSOCIETY_URL` and `ENGINE_SERVICE_TOKEN` (32+ characters) are set;
Reaction also needs `RESEARCH_REACTION_LIVE=true`, which stays off until Zep Cloud (the MiroFish engine's memory graph)
has passed a terms and privacy review. Everything else uses the mock engine. A run keeps the engine it started on; an
engine that answers `503 not_configured` fails the run straight away, never falling back to demo data. Engine names never reach a business:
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

`ResearchEngine`: `createExperiment(tenantId, modelType, brief, audience, inputs, ctx?)`, `run(ref)`, `getStatus(ref)`,
`getResults(ref)`, `cancel(ref)`, where `ref = { tenantId, experimentId }`. An engine answers `EngineNotFound` when the
business doesn't match. Only `runResearchJobs()` (the scheduled job, `/api/jobs/run`) calls an engine.

`inputs` is the model's own inputs (`ReactionInputsSchema`, `MarketInputsSchema`, or the generic `InputsSchema`), and
`ctx` carries `figures` (Market) and `maxTokens`.

To add an engine: write the adapter in `modules/research/adapters/`, add it to `ENGINE_FACTORIES`, and route its model in
`routeFor()`. `tests/research/engine-contract.test.ts` then runs it through a full experiment for every model it supports and
checks it returns a valid `ResearchResult`. HTTP adapters use `adapters/http.ts`, which follows the engine services' contract:
`POST /runs` with `start: false` (createExperiment), `POST /runs/{id}/start` (run), `GET /runs/{id}` with `X-Tenant-Id`
(getStatus, getResults; `phase` maps onto our stages), `POST /runs/{id}/cancel`. A scenario returns
`{ research: <ResearchResult without runMetadata>, meta: { model_type, engine_commit, llm_model, persona_count, rounds,
duration_ms } }`; the adapter builds `runMetadata` from that and the service's token usage.

## The standard ResearchResult (`modules/research/types.ts`)

Checked with `ResearchResultSchema` before anything is stored; an invalid answer fails the run.

- `verdict` (one sentence), `confidence` { level: low | medium | high, reasons }
- `scores` per option (or per segment when there are no options)
- `personaReactions`: summary, first reaction, final stance and position, quote, objections
- `themes` and `objections`, ranked 1, 2, 3... by severity then frequency
- `segments`: best and worst, with why
- `recommendations`, ranked by expected impact
- `suggestedTests`: method, hypothesis, success metric, effort
- `buyerProfile`: industries, company size, locations, job titles, signals (for prospect search). Null for Reaction, and
  for Market when the product is B2C or no job titles were given: nothing is invented to fill it.
- `evidence`: sources with http(s) links only
- `runMetadata`: model, engine, engine commit, LLM model, persona count, rounds, tokens, cost, duration
- `reaction` (Reaction only): risk level and reasons, sentiment per stakeholder group, a timeline (round 0 = first
  reactions, then one point per round), ranked narratives, influencers (a role, never a name), backlash, competitor
  responses, ranked messaging.
- `market` (Market only): every market ranked with a score, a verdict (enter now / later / avoid), reasons and seven
  dimension scores each tagged `figure`, `simulation` or `ai_judgement`, an adoption curve, entry strategy, priority
  segments, localisation needs, economic risks, and its World Bank figures.

## Market figures (`modules/research/figures.ts`)

Nine World Development Indicators per country (income, growth, inflation, population, urban share, internet use, mobile
subscriptions, account ownership, exchange rate), fetched by the background job from `api.worldbank.org` and cached for
30 days in `research.public_figures` (public data, no tenant id; read by anyone, written only by the platform). The job
sends them with a Market run. On the way back the adapter replaces any figures or World Bank evidence the engine returned
with our own, one evidence item per country ("World Bank, World Development Indicators: <country>", CC BY 4.0), so a
reason tagged `figure` can only cite a figure we sent. States and cities use their country's figures, flagged
`countryLevel`. No figure means no figure: the dimension has to be AI judgement.

## Not built yet

The engine-side Reaction and Market scenarios (second PR, after the engine services exist), research screens, charging research credits, and mapping `buyerProfile` onto prospect search
filters (the sales hand-off).
