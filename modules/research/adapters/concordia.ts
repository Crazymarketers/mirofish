import { EngineNotFound, type EngineOptions, type EngineRef, type EngineStatus, type ResearchEngine } from "../contract";
import { STAGES, type Audience, type ExperimentInputs, type ModelType, type ResearchResultInput, type Stage } from "../types";
import { isIdeaTestInputs, type IdeaTestInputs } from "../models/idea-test/inputs";
import { estimateIdeaTest } from "../models/idea-test/estimate";
import { contactsIn, mapIdeaTestAnswer } from "../models/idea-test/map";

/**
 * HTTP adapter for the Concordia engine service (engines/concordia). Speaks the engines' HTTP contract: POST /runs with
 * start:false, POST /runs/{id}/start, GET /runs/{id} with the business in X-Tenant-Id, POST /runs/{id}/cancel.
 * Generic over Concordia scenarios: SCENARIOS maps a research model to its scenario, so another model routed here later
 * adds one entry.
 *
 * Stateless, like a Worker: the engine reference we hand back carries the engine's run id, the business, and the few
 * input facts the answer is checked against (prices sent, market, horizon, the contact details the business wrote).
 * It is never shown to anyone.
 */

export const SCENARIOS: Partial<Record<ModelType, string>> = { idea_test: "idea_test" };
const MAX_SECONDS = 2 * 3600;
const TIMEOUT_MS = 10_000;

export type ConcordiaOptions = EngineOptions & { url?: string; token?: string };
type Ref = {
  v: 1; r: string; t: string; m: ModelType; c: number;
  i: Pick<IdeaTestInputs, "market" | "pricing" | "horizonMonths" | "personaCount">;
  a: string[];
};

const encode = (s: Ref) => "cc_" + Buffer.from(JSON.stringify(s)).toString("base64url");
function decode(ref: EngineRef): Ref {
  if (!ref.experimentId.startsWith("cc_")) throw new EngineNotFound();
  let s: Ref;
  try { s = JSON.parse(Buffer.from(ref.experimentId.slice(3), "base64url").toString("utf8")); } catch { throw new EngineNotFound(); }
  if (s?.v !== 1 || s.t !== ref.tenantId || typeof s.r !== "string" || !/^[\w-]{1,64}$/.test(s.r) || !SCENARIOS[s.m]) throw new EngineNotFound();
  return s;
}

/** Config from the environment: the service URL and its token. Without both, the model stays on the demo engine. */
export function concordiaConfigured(env: Record<string, string | undefined> = process.env): boolean {
  return !!env.RESEARCH_CONCORDIA_URL && !!env.ENGINE_SERVICE_TOKEN && env.ENGINE_SERVICE_TOKEN.length >= 32;
}

/**
 * What the run needs beyond the inputs: the approved focus group and the token cap. The shared research layer will pass
 * both in its run plan; until then the cap is this model's own estimate and the scenario builds personas from the
 * audience. This is the one place to switch over.
 */
export function runPlanFor(inputs: IdeaTestInputs): { personas: unknown[]; maxTokens: number } {
  return { personas: [], maxTokens: estimateIdeaTest(inputs).tokens };
}

/** Business text goes to the engine in clearly separate fields; the scenario fences it before any persona sees it. */
function payload(brief: string, audience: Audience, i: IdeaTestInputs, personas: unknown[]) {
  return {
    idea: brief, problem: i.problem, market: i.market,
    target_customer: { description: audience.description, industries: audience.industries, company_sizes: audience.companySizes, locations: audience.locations, job_titles: audience.jobTitles },
    pricing: { currency: i.pricing.currency, proposed_price: i.pricing.proposedPrice, model: i.pricing.model, unit: i.pricing.unit ?? null, price_points: i.pricing.pricePoints },
    alternatives: i.alternatives.map((a) => ({ name: a.name, kind: a.kind, description: a.description ?? null, price: a.price ?? null })),
    features: i.features, segments: i.segments, persona_count: i.personaCount, horizon_months: i.horizonMonths, personas,
  };
}

export function concordiaEngine(o: ConcordiaOptions = {}): ResearchEngine {
  const now = o.now ?? Date.now;
  const doFetch = o.fetch ?? fetch;
  const base = () => {
    const url = o.url ?? process.env.RESEARCH_CONCORDIA_URL;
    const token = o.token ?? process.env.ENGINE_SERVICE_TOKEN;
    if (!url || !token) throw new Error("The Concordia engine service isn't configured");
    return { url: url.replace(/\/+$/, ""), token };
  };
  async function call(method: string, path: string, s: { t: string } | null, body?: unknown) {
    const { url, token } = base();
    const headers: Record<string, string> = { authorization: `Bearer ${token}`, accept: "application/json" };
    if (s) headers["x-tenant-id"] = s.t;
    if (body !== undefined) headers["content-type"] = "application/json";
    const res = await doFetch(`${url}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(TIMEOUT_MS) });
    return res;
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  async function read(s: Ref): Promise<any> {
    const res = await call("GET", `/runs/${encodeURIComponent(s.r)}`, s);
    if (res.status === 404) throw new EngineNotFound();
    if (!res.ok) throw new Error(`Concordia service answered ${res.status}`);
    return res.json();
  }
  /** A run that ended early still counts if it kept a usable partial answer (the module checks it fully). */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const usablePartial = (b: any) => (b.status === "stopped") && b.partial === true && b.result && typeof b.result === "object";

  return {
    key: "concordia",
    modelTypes: Object.keys(SCENARIOS) as ModelType[],

    async createExperiment(tenantId: string, modelType: ModelType, brief: string, audience: Audience, inputs: ExperimentInputs) {
      const scenario = SCENARIOS[modelType];
      if (!scenario) throw new Error("This research model doesn't run on Concordia");
      if (!isIdeaTestInputs(inputs)) throw new Error("An Idea test needs its own inputs");
      const plan = runPlanFor(inputs);
      const res = await call("POST", "/runs", null, {
        tenant_id: tenantId, scenario, inputs: payload(brief, audience, inputs, plan.personas),
        limits: { max_tokens: plan.maxTokens, max_seconds: MAX_SECONDS }, start: false,
      });
      if (res.status !== 202 && res.status !== 201 && res.status !== 200) throw new Error(`Concordia service answered ${res.status}`);
      const runId = String(((await res.json()) as { run_id?: unknown }).run_id ?? "");
      if (!/^[\w-]{1,64}$/.test(runId)) throw new Error("Concordia service sent no usable run id");
      return encode({
        v: 1, r: runId, t: tenantId, m: modelType, c: now(),
        i: { market: inputs.market, pricing: inputs.pricing, horizonMonths: inputs.horizonMonths, personaCount: inputs.personaCount },
        a: contactsIn([brief, audience.description, inputs.problem, inputs.pricing.unit ?? "", ...inputs.alternatives.flatMap((x) => [x.name, x.description ?? "", x.price ?? ""]), ...inputs.features]),
      });
    },

    async run(ref) {
      const s = decode(ref);
      const res = await call("POST", `/runs/${encodeURIComponent(s.r)}/start`, s);
      if (res.status === 404) throw new EngineNotFound();
      // 409: already started (a retried job). Anything else that isn't success is retried by the job.
      if (!res.ok && res.status !== 409) throw new Error(`Concordia service answered ${res.status}`);
    },

    async getStatus(ref): Promise<EngineStatus> {
      const s = decode(ref);
      const b = await read(s);
      const pct = (x: unknown, lo: number) => Math.max(lo, Math.min(99, Number.isFinite(Number(x)) ? Math.floor(Number(x)) : lo));
      switch (b.status) {
        case "created": case "queued": return { status: "queued", percent: 0 };
        case "running": {
          const stage: Stage = (STAGES as readonly string[]).includes(b.phase) ? b.phase : "individual_evaluation";
          return { status: stage, percent: pct(b.percent, Math.round((STAGES.indexOf(stage) / STAGES.length) * 100)) };
        }
        case "succeeded": return { status: "complete", percent: 100 };
        default:
          if (usablePartial(b)) return { status: "complete", percent: 100 };
          return { status: "failed", percent: pct(b.percent, 0), error: b.status === "stopped" ? "Stopped at its limit without a usable answer" : "Engine run failed" };
      }
    },

    async getResults(ref): Promise<ResearchResultInput> {
      const s = decode(ref);
      const b = await read(s);
      if (b.status !== "succeeded" && !usablePartial(b)) throw new Error("The run hasn't finished yet");
      const u = b.usage ?? {};
      return mapIdeaTestAnswer(b.result, {
        inputs: s.i, allowedContacts: s.a, engineKey: "concordia",
        usage: { prompt: Math.max(0, Math.floor(Number(u.prompt_tokens) || 0)), completion: Math.max(0, Math.floor(Number(u.completion_tokens) || 0)) },
        durationMs: Math.max(0, now() - s.c),
        // Our dollar cost is priced by the shared research layer from tokens; the engine doesn't know it.
        costCents: 0,
      });
    },

    async cancel(ref) {
      const s = decode(ref);
      const res = await call("POST", `/runs/${encodeURIComponent(s.r)}/cancel`, s);
      // Safe to repeat and after the end: gone (404) or already finished (409) both mean there is nothing to stop.
      if (!res.ok && res.status !== 404 && res.status !== 409) throw new Error(`Concordia service answered ${res.status}`);
    },
  };
}
