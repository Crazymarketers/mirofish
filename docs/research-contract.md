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

Optional: `ask(ref, personaIds | "all", question)` answers follow-up questions for persona chat after a run. It is only
called from the job queue (operation `ask`), never while a request waits. Engines without it hide persona chat.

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

Optional fields (older results stay valid without them): per persona `segment`, `initialStance`, `reasoning` and
`interview`; per recommendation `lever` (message, offer, price, feature, audience, timing) and `proposal`; and
`opinionShift`, counts per stance for each round (2 to 20 entries; the Reaction model gives one per round).

## Results, desired outcomes and persona chat

Screens: `/marketing/experiments/[id]/results` (plus `/results/print` for the PDF export) and `/marketing/experiments/[id]/outcome`.
Module calls: `resultsPage`, `followUp`, `recordExport`, `startOutcome`, `approveRound`, `stopOutcome`, `getOutcome`,
`askPersonas`, `listChats`. Tables in migration 0036: `outcome_goals`, `outcome_rounds`, `outcome_variants`,
`persona_chats`. A desired outcome tests one run per change, up to 3 changes a round, and stops when the target is met,
when the best result gains under 2 points two rounds running, or at the plan's round limit (3 for now). Each round shows
an "up to N credits" estimate and only runs when a marketing lead accepts it.

Stand-ins in `modules/research/ports.ts` until the shared research layer and Marketing department land: credit estimates,
plan round limit and budget check. Nothing is charged yet.

## Not built yet

Real HTTP engine adapters, research screens, charging research credits, and mapping `buyerProfile` onto prospect search
filters (the sales hand-off).

## AI simulation disclaimer

- `createExperiment` and `run` refuse with `{ ok: false, field: "consent" }` until the signed-in person has accepted the
  current disclaimer version (per person, per business). Send them to `/app/research/consent?next=<this page>`.
- Wording and version: `modules/disclaimer/text.ts`. Changing the agreed wording needs a new version and fingerprint
  (`modules/disclaimer/fingerprint.ts`); a new version asks everyone to accept again.
- Screens use `components/research/Disclaimer.tsx`: `SimulationNotice` (top of results) and `SimulationFooter` (bottom),
  `SimulatedLabel kind="persona"` on persona cards and quotes, `SimulatedLabel kind="sales"` on buyer profiles and
  playbooks sent to sales, `OutcomeCaveat` in desired-outcome mode.
- Exports: `withDisclaimer(html)` for shared links and HTML-to-PDF, `disclaimerText("short" | "full")` for other PDF
  renderers. tests/disclaimer/screens.test.tsx fails if a research file named `*export*`, `*pdf*` or `*share*` doesn't
  import the disclaimer.
