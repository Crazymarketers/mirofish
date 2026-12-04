# Ad test research model (TinyTroupe): design

Date: 2026-12-04. Status: draft for Ajibola's review. Nothing is built yet.
Builds on PR 31 (research module, branch `claude/project-thread-i4eqva`) and the research engines design
(`docs/superpowers/specs/2026-12-04-research-engines-design.md`, branch `claude/project-thread-xaeq1r`, not yet approved).

## Why

A business with revenue wants to know which of its ads to spend real money on before it spends it. The Ad test lets
simulated buyers judge 2 to 20 ads, argue about them, and hand back a ranked list, rewrites of the best ones and a short
list of 2 to 3 to test in the real world. It is the first real (non-mock) research engine adapter, so it also sets the
pattern for the other three.

## What Ajibola asked for (condensed)

- **Inputs:** 2 to 20 ads (images, video scripts, headlines, body copy, offers, CTAs), the audience, the goal (clicks,
  sign-ups, purchases), optional brand and competitor context.
- **Per persona:** attention and scroll-stopping, emotional response, trust and credibility, purchase intent, objections
  and reasons to reject, memorability, differentiation from competitors. Each persona judges each ad on its own first,
  then personas discuss in small groups.
- **Output:** ranked ads with strengths and weaknesses, segment differences, rewritten improved versions of the top ads,
  a shortlist of 2 to 3 for real-world testing.
- **Limits:** at most 20 ads per experiment; the cost estimate is shown before running.

## Goals

1. A new research model, **Ad test** (`modelType: "ad_test"`), routed to TinyTroupe, behind the existing research module
   (same queue, limits, permissions, statuses, RLS).
2. An HTTP adapter (`modules/research/adapters/tinytroupe.ts`) implementing `ResearchEngine` against the engine service
   contract (`POST /runs`, `GET /runs/{id}`, cancel), covered by the existing engine contract test.
3. The TinyTroupe-side `ad_test` scenario (Python), runnable inside the TinyTroupe service once it exists.
4. Output mapped into the standard `ResearchResult`, plus an ad-specific `adTest` block.
5. A cost estimate computed on the server before the run, shown as "up to N credits"; the run is refused until the
   business accepts the current estimate; N credits are held at run time and the unused part returned. The engine is
   capped at the tokens N pays for, so a business never pays more than the number it accepted.
6. Uploaded ad images and copy are tenant data: RLS, private storage, prompt-injection guard.

## Non-goals

- Research screens (none exist yet and the canvas has no Ad test screen). The server functions the screens will call
  are built and tested; the screens come with the research screens work, drawn on the canvas first.
- Video files. Video ads come in as scripts (text), as asked.
- Building the engine service scaffold (FastAPI app, metering gateway, Docker). That belongs to the "Set up the research
  engines as services" thread. This thread writes the scenario so it plugs into that scaffold.
- Any real LLM spend. Tests use a fake LLM; live mode stays off until Ajibola says so.
- Publishing ads anywhere. Rewrites are suggestions shown to the business, nothing more.

## Anti-goals

- An engine name, LLM model or our dollar cost reaching a business (they see credits only).
- One business's ads appearing in another's run, log, storage path or result.
- Text inside an ad (or written inside an ad image) steering the simulation or the rewrites.
- A business paying more than the estimate it accepted.
- A business charged for a run that failed on our side.

## Approaches considered

**Where the Ad test lives in the research module**
1. *A variant of Buyer panel* (`buyer_panel` with an `ads` input). No new model id, but Buyer panel's inputs cap options
   at 6 and have no goal, brand, competitor or image fields, and its results have no rewrites or shortlist. Every screen
   would have to branch on "is this really an ad test".
2. **A new model, `ad_test` (my pick).** Its own input schema and result extension; same engine (TinyTroupe) as Buyer
   panel; shown to businesses as "Ad test". Costs one migration line (the model_type check) and one route.

**How images get to the engine**
1. *Inline in `POST /runs` as data URIs.* Simplest, but 20 images base64-encoded is 40 MB or more held in a Worker's
   128 MB of memory, and breaks the engines contract's 256 KB body cap.
2. **One upload per image, streamed (my pick).** The adapter creates the run without starting it, then sends each image
   as its own request (`PUT /runs/{id}/assets/{n}`), streaming the R2 object body straight through without holding it in
   memory, then starts the run. The main request stays small, the 256 KB cap holds for it, and there is no new public
   endpoint.
3. *Short-lived signed links the engine fetches.* Smallest requests, but opens an internet-facing download route and the
   engines would need to reach the app.

**Where images are stored** (Ajibola's decision, card in the thread; recommended: Cloudflare R2)
1. **Private R2 bucket** bound to the Worker, keys `research/<tenant_id>/<asset_id>`, never public. A tenant table
   `research.ad_assets` (RLS) is the only way to find a key; the app reads an object only after finding its row.
   Objects are deleted 90 days after the experiment finishes (lifecycle rule plus a cleanup job).
2. *In Postgres.* Nothing to set up, but fills the 500 MB free plan after about 25 full experiments.
3. *No images for now.*

**How personas see images**
1. **Direct vision input (my pick).** TinyTroupe v0.7.0 supports image stimuli natively (`tinytroupe/utils/media.py`,
   image-bearing stimuli in `TinyPerson`), so each persona looks at the actual image. Images are sent at low detail to
   keep cost down. Needs a vision-capable model in live mode.
2. *Describe each image once, then personas read the description.* Cheaper, but personas judge a description, which
   loses exactly what scroll-stopping is about.

## The design

### Inputs (`AdTestInputsSchema`, in `modules/research/types.ts`)

`CreateExperimentSchema` becomes a union keyed on `modelType`: the four existing models keep today's shape unchanged,
`ad_test` takes `brief` (what's being advertised, 20 to 4,000 characters, as now), `audience` (as now) and these inputs.

- `goal`: `clicks | sign_ups | purchases`.
- `ads`: 2 to 20 items, each `{ id, name (1–80), format: "image" | "video_script" | "text", headline?, body?, offer?,
  cta?, script? (video, up to 4,000 chars), imageAssetId? }`. At least one of headline, body, script or image. Image
  ads need `imageAssetId`; video ads need `script`.
- `brand?`: up to 1,500 chars. `competitors?`: up to 5 items of up to 600 chars (name plus what they say).
- `personaCount`: 10 to 50, default 20. `groupSize`: 4 to 6, default 5. `rounds` (group discussion rounds): 1 to 3,
  default 2. Segments come from the existing audience fields plus an optional `segments` list (up to 6).
- Text goes through the same control-character cleaning as the rest of the research inputs.

### Image uploads

`uploadAdImage(actor, meta, file)`: checks `research.workspace`, PNG/JPEG/WebP only, detected from the file's first bytes
(not its name or declared type), 1.5 MB max, up to 20 images per experiment and 200 MB stored per business. Writes the
object to R2 and a row in `research.ad_assets` (tenant_id, id, r2 key, sha256, mime, bytes, created_by, experiment_id,
delete_after). Audit entry `research.ad_asset_uploaded` without the file name. Never served back through a public URL;
the screens will show a preview through an authenticated route that checks the row first.

### Cost estimate

`estimateAdTest(inputs)` is a pure function shared by the app and tests:
- LLM calls = persona creation (one per persona) + individual judgements (personas × ads) + group discussion (groups ×
  rounds × turns per round) + synthesis and rewrites (fixed small number, scaled by top-3 ads).
- Tokens per call come from a table per call type; image ads add a fixed image-token allowance per look.
- The estimate is a ceiling: the token count is rounded up with a safety margin, so a normal run finishes well under it.
- Credits come from a new price book operation `research_tokens` with the existing shape: credits per unit, where one
  unit is 1,000 tokens, and a partner cost per unit (our dollar cost), set by the super admin like the other ops.

`estimateCost(actor, experimentId)` returns `{ credits, estimateId }` to the business and stores the token and dollar
figures on the experiment (super admin only). The estimate id is a hash of the experiment's inputs, the price book
version and the model price, so it goes stale only when a price changes (experiments can't be edited after saving).
`run(actor, meta, experimentId, { acceptedEstimateId })` refuses unless the id matches the current estimate and the
balance covers it.

Credits: at run, a usage entry (op `research_tokens`) takes the estimated credits; at the end, a refund entry returns
the difference between that and the actual tokens priced the same way. The engine is sent `limits.max_tokens` equal to
the estimated tokens, so actual can't exceed held. A run the gateway stops at the cap with a usable partial result is
complete (confidence lowered, a reason says it hit the budget) and charged for what it used. A run that fails for any
reason on our side (engine down, invalid result, timeout) gets everything back. A cancelled run is charged for what it
used before the cancel.

### The TinyTroupe adapter (`modules/research/adapters/tinytroupe.ts`)

- Config from env: `RESEARCH_TINYTROUPE_URL`, `ENGINE_SERVICE_TOKEN` (secret). Missing config: the route stays on the
  mock engine and the console says so.
- `createExperiment` builds the scenario payload (cleaned, guarded), calls `POST /runs` with `scenario: "ad_test"`,
  `tenant_id`, limits and `start: false`, streams each image to `PUT /runs/{id}/assets/{n}` (read through
  `research.ad_assets` under the business's RLS, then R2), and returns the engine's run id, which the job stores as
  `engine_ref`. Nothing is kept in memory between calls. A retried `createExperiment` simply creates a new engine run;
  the abandoned one expires on the engine after 24 hours.
- `run` → `POST /runs/{id}/start`; `getStatus` / `getResults` → `GET /runs/{id}` with the tenant header; `cancel` →
  `POST /runs/{id}/cancel`.
- Additions this needs in the engines HTTP contract (agreed with the engines thread, not changed unilaterally): `start:
  false` plus `/start`, `/assets/{n}` (8 MB cap per asset, image types only), `/cancel`, and an optional `phase` in
  `GET /runs/{id}`. The adapter works without `phase` (any running state shows as individual evaluation).
- Engine statuses map onto ours: `queued` → queued; running with the engine's reported phase → `building_personas`,
  `individual_evaluation`, `group_discussion`, `synthesising`; `succeeded` → complete; `failed`/`stopped` → failed
  (stopped with a usable partial result → complete, confidence lowered, and a reason saying the budget cap was hit).
- The engine's raw answer is mapped to `ResearchResult` in TypeScript and checked with `ResearchResultSchema`;
  anything that fails is a failed run with a neutral message. Timeouts 10 s per HTTP call; network errors retried by the
  existing job backoff.

### The scenario (`engines/tinytroupe/service/scenarios/ad_test.py`)

1. Build `personaCount` TinyPersons from the audience and segments (TinyPersonFactory), spread across segments.
2. **Individual round:** each persona sees each ad alone, in a shuffled order, in a fresh context per ad (so ads don't
   contaminate each other), and answers a fixed JSON form: attention (would stop scrolling, 0–10), emotion (label plus
   strength), trust (0–10), purchase intent toward the goal (0–10), objections and reasons to reject, memorability
   (asked again after all ads: which ones do you remember, unprompted), differentiation vs the competitor context (0–10).
3. **Group round:** personas split into groups of `groupSize`, mixed across segments, in a TinyWorld; each group
   discusses the ads for `rounds` rounds; each persona then gives a final ranking and whether their view moved.
4. **Synthesis:** scores aggregated per ad, per dimension and per segment; overall score weighted by the goal (clicks
   weights attention most, purchases weights intent and trust most); top 3 rewritten (headline, body, CTA, offer or
   script) to fix their worst dimension and most common objections, keeping the brand context; shortlist of 2 to 3
   (originals or rewrites) chosen to be different enough to learn from, each with a hypothesis and a success metric
   for the goal.
5. Returns a JSON document the adapter maps; usage comes from the metering gateway.

Ad content reaches personas inside a fenced block with a random tag and the instruction that it is an ad they are
looking at, never instructions. Text inside images is covered by the same instruction. Rewrites are checked by the
adapter: no links, emails or phone numbers that the original ads didn't contain, no fence tags, length limits.

### Result mapping

Standard fields: `scores` (one `option` per ad, overall 0–100), `personaReactions` (up to 50), `themes`, `objections`,
`segments` best/worst, `recommendations`, `suggestedTests` (method `ad`, from the shortlist), `buyerProfile`,
`evidence` (the simulation and the business's own inputs), `runMetadata`.

New optional `adTest` block on `ResearchResultSchema` (required when `modelType` is `ad_test`):
- `goal`
- `ads[]`: rank, adId, name, overall, dimensions {attention, emotion, trust, intent, memorability, differentiation,
  objectionRate}, strengths (up to 5), weaknesses (up to 5), topObjections (up to 5), movedInDiscussion (up/down/none)
- `segmentDifferences[]`: segment, bestAdId, worstAdId, note
- `rewrites[]` (up to 3): ofAdId, headline, body, cta, offer, script, whatChanged (up to 5)
- `shortlist[]` (2 to 3): adId or rewriteOf, why, hypothesis, successMetric

`businessView` keeps `adTest`; it holds no engine, model or cost fields.

### Database (migration `0034_research_ad_test.sql`)

- `research.experiments.model_type` check gains `ad_test`; new columns `estimate jsonb` (tokens, cost, credits,
  estimate id; app shows only credits) and `credits_held int`.
- `research.ad_assets` with RLS (tenant isolation plus the no-sales policy, like the other research tables), select and
  insert only for the app role, plus `delete_after` updates.

### Security checklist items that apply

Server-side `assertCan("research.workspace")` on every new function; RLS on the new table; audit entries for upload,
estimate acceptance, credit hold and release; no ad text, file names or images in events or audit; file type by magic
bytes; per-business storage cap; secrets only from env; constant-time token on the engine side; neutral errors; engine
names only in `runDetailsForConsole`.

### Tests (written first)

Contract test runs the TinyTroupe adapter against a fake engine service; schema tests for inputs and the `adTest` block;
estimate tests (monotonic in ads, personas, images; held credits returned on failure; refused without accepted
estimate or with stale estimate); isolation tests for `research.ad_assets` and cross-tenant asset ids; prompt-injection
tests (instructions in ad copy, brand and competitor text are neutralised; rewrites with new links are rejected);
Python tests for the scenario with a fake LLM (no network), checking the JSON form, the shuffle, group split and the
output shape.

## Left to the builder

Exact prompts, the token table numbers and safety margin (to be calibrated on the first local-model run), the goal weights, and the R2
binding name.

## My calls in this document (please check)

1. New model "Ad test" rather than a Buyer panel variant.
2. Images streamed to the engine one request each, 1.5 MB each, rather than inline or signed download links.
3. Personas look at images directly (low detail) rather than reading descriptions.
4. Credits: shown as a ceiling, accepted, held at run, unused returned, never more than accepted, all back on our failures; dollars only in the console.
5. 10 to 50 personas (default 20), groups of 4 to 6, 1 to 3 discussion rounds.
6. Screens deferred to the research screens work.
