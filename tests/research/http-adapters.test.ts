import { describe, it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import { mirofishEngine } from "@/modules/research/adapters/mirofish";
import { agentsocietyEngine } from "@/modules/research/adapters/agentsociety";
import { EngineNotConfigured, EngineNotFound, type ResearchEngine } from "@/modules/research/contract";
import { AudienceSchema, MarketInputsSchema, ReactionInputsSchema, validateResult, ResearchResultSchema } from "@/modules/research/types";
import type { CountryFigures } from "@/modules/research/figures";
import { fakeEngineOptions, FAKE_TOKEN, type FakeEngineOptions } from "../helpers/fake-engine";

const audience = AudienceSchema.parse({ description: "Owners of small service businesses that use a bookkeeper", jobTitles: ["Owner"], industries: ["Professional services"] });
const BRIEF = "From 1 March our monthly bookkeeping plan goes from $149 to $179 for all existing and new clients.";
const reaction = ReactionInputsSchema.parse({
  announcementType: "price_rise", rounds: 3, personaCount: 30,
  stakeholders: [{ kind: "customers", label: "Existing clients" }, { kind: "media", label: "Local press" }],
  seedDocuments: [{ title: "Letter", text: "SECRET-SEED-TEXT the reasons for the change" }],
});
const market = MarketInputsSchema.parse({
  product: { name: "Acme Books", category: "Bookkeeping", sells: "b2b", price: { amount: 49, currency: "USD", period: "monthly" } },
  markets: [{ name: "Kenya", kind: "country", countryCode: "KE" }, { name: "Lagos", kind: "city", countryCode: "NG" }, { name: "Ghana", kind: "country", countryCode: "GH" }],
  personaCount: 20, horizonMonths: 12,
});
const FIG = (cc: string, name: string): CountryFigures => ({
  countryCode: cc, evidence: { id: `WB-${cc}`, title: `World Bank, World Development Indicators: ${name}`, url: `https://data.worldbank.org/country/${cc}`, kind: "dataset" },
  figures: [{ indicator: "IT.NET.USER.ZS", label: "Internet users", value: 40, unit: "% of population", year: 2023 }, { indicator: "NY.GDP.PCAP.PP.CD", label: "GDP per person (PPP)", value: 6000, unit: "international $", year: 2023 }],
});
const figures = [FIG("KE", "Kenya"), FIG("NG", "Nigeria")]; // Ghana: no figures at all

async function runToEnd(e: ResearchEngine, tenantId: string, model: "reaction" | "market") {
  const id = await e.createExperiment(tenantId, model, BRIEF, audience, model === "reaction" ? reaction : market, model === "market" ? { figures } : {});
  const ref = { tenantId, experimentId: id };
  await e.run(ref);
  const seen: string[] = [];
  for (let i = 0; i < 50; i++) {
    const s = await e.getStatus(ref);
    seen.push(s.status);
    if (s.status === "complete" || s.status === "failed") break;
  }
  return { ref, seen };
}

function setup(which: "mirofish" | "agentsociety", o: FakeEngineOptions = {}) {
  const opts = fakeEngineOptions(o);
  // The adapter re-reads figures from the cache when results come back; here that's the same figures we sent.
  const figuresFor = async (codes: string[]) => figures.filter((f) => codes.includes(f.countryCode));
  const engine = which === "mirofish" ? mirofishEngine(opts) : agentsocietyEngine({ ...opts, figuresFor });
  return { engine, fake: opts.fake };
}

describe("engine service adapters", () => {
  it("each serves its own model only", () => {
    expect(setup("mirofish").engine.modelTypes).toEqual(["reaction"]);
    expect(setup("agentsociety").engine.modelTypes).toEqual(["market"]);
  });

  it("creates the run unstarted, starts it, and names the business on every call", async () => {
    const { engine, fake } = setup("mirofish");
    const tenantId = randomUUID();
    await runToEnd(engine, tenantId, "reaction");
    const [create, start, ...rest] = fake.requests;
    expect(create.method).toBe("POST");
    expect(create.url).toBe("http://engine-service/runs");
    expect(create.body).toMatchObject({ scenario: "reaction", tenant_id: tenantId, start: false });
    expect((create.body as { limits: { max_tokens: number; max_seconds: number } }).limits.max_seconds).toBe(7200);
    expect(start.url).toMatch(/\/runs\/[0-9a-f-]+\/start$/);
    for (const r of [create, start, ...rest]) expect(r.headers.authorization).toBe(`Bearer ${FAKE_TOKEN}`);
    for (const r of [start, ...rest]) expect(r.headers["x-tenant-id"]).toBe(tenantId);
  });

  it("maps the engine's phases onto our stages, then completes", async () => {
    const { engine } = setup("mirofish");
    const { seen } = await runToEnd(engine, randomUUID(), "reaction");
    expect(seen[0]).toBe("queued");
    expect(seen).toContain("group_discussion");
    expect(seen.at(-1)).toBe("complete");
  });

  it("shows an unknown phase as individual evaluation", async () => {
    const { engine } = setup("mirofish", { phases: ["warming_up"] });
    const { seen } = await runToEnd(engine, randomUUID(), "reaction");
    expect(seen).toContain("individual_evaluation");
  });

  it("builds run metadata from the engine's usage, and never puts the service token in a result", async () => {
    const { engine } = setup("mirofish");
    const { ref } = await runToEnd(engine, randomUUID(), "reaction");
    const raw = await engine.getResults(ref);
    const r = ResearchResultSchema.parse(raw);
    expect(r.runMetadata).toMatchObject({ modelType: "reaction", engine: "mirofish", engineCommit: "985f89f49acb", llmModel: "fake-llm-1", personaCount: 30, rounds: 3, durationMs: 4200 });
    expect(r.runMetadata.tokens).toEqual({ prompt: 120_000, completion: 30_000, total: 150_000 });
    expect(JSON.stringify(raw)).not.toContain(FAKE_TOKEN);
  });

  it("sends seed documents to the engine only, inside the run inputs", async () => {
    const { engine, fake } = setup("mirofish");
    await runToEnd(engine, randomUUID(), "reaction");
    const withSeed = fake.requests.filter((r) => JSON.stringify(r.body ?? "").includes("SECRET-SEED-TEXT"));
    expect(withSeed).toHaveLength(1);
    expect(withSeed[0].url).toBe("http://engine-service/runs");
  });

  it("answers not found when another business asks about the run", async () => {
    const { engine } = setup("mirofish");
    const { ref } = await runToEnd(engine, randomUUID(), "reaction");
    await expect(engine.getStatus({ ...ref, tenantId: randomUUID() })).rejects.toBeInstanceOf(EngineNotFound);
    await expect(engine.getResults({ ...ref, tenantId: randomUUID() })).rejects.toBeInstanceOf(EngineNotFound);
    await expect(engine.getStatus({ ...ref, experimentId: "../../etc" })).rejects.toBeInstanceOf(EngineNotFound);
  });

  it("says the engine isn't set up when it answers 503", async () => {
    const { engine } = setup("mirofish", { notConfigured: true });
    await expect(engine.createExperiment(randomUUID(), "reaction", BRIEF, audience, reaction)).rejects.toBeInstanceOf(EngineNotConfigured);
  });

  it("reports a failed run without the engine's own error text", async () => {
    const { engine } = setup("mirofish", { fail: true });
    const { ref, seen } = await runToEnd(engine, randomUUID(), "reaction");
    expect(seen.at(-1)).toBe("failed");
    const s = await engine.getStatus(ref);
    expect(s.status === "failed" && s.error).toBe("The engine reported a failed run");
  });

  it("refuses a model it doesn't serve", async () => {
    const { engine } = setup("mirofish");
    await expect(engine.createExperiment(randomUUID(), "market", BRIEF, audience, market)).rejects.toThrow();
  });

  it("cancel is safe to call more than once and after the end", async () => {
    const { engine } = setup("mirofish");
    const { ref } = await runToEnd(engine, randomUUID(), "reaction");
    await engine.cancel(ref);
    await engine.cancel(ref);
  });
});

describe("market adapter and figures", () => {
  it("sends the figures to the engine with the inputs", async () => {
    const { engine, fake } = setup("agentsociety");
    await runToEnd(engine, randomUUID(), "market");
    expect((fake.requests[0].body as { inputs: { figures: unknown } }).inputs.figures).toEqual(figures);
    expect((fake.requests[0].body as { scenario: string }).scenario).toBe("market_entry");
  });

  it("puts our own World Bank evidence and figures on the result, flagging city figures as country level", async () => {
    const { engine } = setup("agentsociety");
    const { ref } = await runToEnd(engine, randomUUID(), "market");
    const v = validateResult(await engine.getResults(ref));
    expect(v.ok ? [] : v.issues).toEqual([]);
    const r = v.ok ? v.result : null!;
    expect(r.evidence.filter((e) => e.kind === "dataset").map((e) => e.id).sort()).toEqual(["WB-KE", "WB-NG"]);
    const lagos = r.market!.markets.find((m) => m.name === "Lagos")!;
    expect(lagos.figures).toHaveLength(2);
    expect(lagos.figures.every((f) => f.countryLevel && f.evidenceId === "WB-NG")).toBe(true);
    const kenya = r.market!.markets.find((m) => m.name === "Kenya")!;
    expect(kenya.figures.every((f) => !f.countryLevel)).toBe(true);
    expect(kenya.reasons.some((x) => x.basis === "figure" && x.evidenceId === "WB-KE")).toBe(true);
    expect(r.market!.markets.find((m) => m.name === "Ghana")!.figures).toEqual([]);
  });

  it("replaces figures the engine made up with the ones we sent", async () => {
    const { engine } = setup("agentsociety", { tamper: (r: any) => { r.market.markets[0].figures = [{ indicator: "X", label: "Made up", value: 99, unit: "%", year: 2024, evidenceId: "WB-KE", countryLevel: false }]; } }); // eslint-disable-line @typescript-eslint/no-explicit-any
    const { ref } = await runToEnd(engine, randomUUID(), "market");
    const r = ResearchResultSchema.parse(await engine.getResults(ref));
    expect(r.market!.markets.flatMap((m) => m.figures).some((f) => f.label === "Made up")).toBe(false);
  });

  it("turns a figure-based reason into AI judgement when it cites anything but that market's own figures", async () => {
    const { engine } = setup("agentsociety", {
      tamper: (r: any) => { // eslint-disable-line @typescript-eslint/no-explicit-any
        r.evidence.push({ id: "WB-GH", title: "World Bank: Ghana", url: "https://data.worldbank.org/country/GH", kind: "dataset" });
        const by = (n: string) => r.market.markets.find((m: { name: string }) => m.name === n);
        by("Ghana").reasons.unshift({ text: "Incomes are high.", basis: "figure", evidenceId: "WB-GH" }); // Ghana has no figures
        by("Ghana").reasons.unshift({ text: "Kenya's numbers apply here.", basis: "figure", evidenceId: "WB-KE" }); // another country's
        by("Lagos").reasons.unshift({ text: "The simulation is a statistic.", basis: "figure", evidenceId: "E1" }); // not a figure
        by("Ghana").dimensions.affordability = { score: 90, basis: "figure" };
        by("Ghana").economicRisks.push({ risk: "Inflation", level: "high", basis: "figure" });
      },
    });
    const { ref } = await runToEnd(engine, randomUUID(), "market");
    const v = validateResult(await engine.getResults(ref));
    expect(v.ok ? [] : v.issues).toEqual([]);
    const r = v.ok ? v.result : null!;
    const ghana = r.market!.markets.find((m) => m.name === "Ghana")!;
    expect(ghana.reasons.every((x) => x.basis !== "figure" && !x.evidenceId)).toBe(true);
    expect(ghana.dimensions.affordability.basis).toBe("ai_judgement");
    expect(ghana.economicRisks.every((x) => x.basis !== "figure")).toBe(true);
    const lagos = r.market!.markets.find((m) => m.name === "Lagos")!;
    expect(lagos.reasons.filter((x) => x.basis === "figure").every((x) => x.evidenceId === "WB-NG")).toBe(true);
    expect(r.evidence.filter((e) => e.id === "WB-GH")).toEqual([]);
  });

  it("removes links from evidence the engine supplies itself", async () => {
    const { engine } = setup("agentsociety", { tamper: (r: any) => { r.evidence.push({ id: "X9", title: "Looks official", url: "https://evil.example/phish", kind: "web" }); } }); // eslint-disable-line @typescript-eslint/no-explicit-any
    const { ref } = await runToEnd(engine, randomUUID(), "market");
    const r = ResearchResultSchema.parse(await engine.getResults(ref));
    expect(r.evidence.find((e) => e.id === "X9")!.url).toBeNull();
    expect(r.evidence.filter((e) => e.kind === "dataset").every((e) => e.url!.startsWith("https://data.worldbank.org/"))).toBe(true);
  });

  it("keeps within the evidence limit, dropping uncited engine evidence first", async () => {
    const { engine } = setup("agentsociety", {
      tamper: (r: any) => { for (let i = 0; i < 27; i++) r.evidence.push({ id: `S${i}`, title: `Source ${i}`, url: null, kind: "simulation" }); }, // eslint-disable-line @typescript-eslint/no-explicit-any
    });
    const { ref } = await runToEnd(engine, randomUUID(), "market");
    const v = validateResult(await engine.getResults(ref));
    expect(v.ok ? [] : v.issues).toEqual([]);
    expect(v.ok && v.result.evidence.filter((e) => e.kind === "dataset").length).toBe(2);
  });
});

describe("engine service edge cases", () => {
  it("keeps a run that stopped at its budget with a partial result, marked partial and low confidence", async () => {
    const opts = fakeEngineOptions();
    const engine = mirofishEngine(opts);
    const tenantId = randomUUID();
    const { ref } = await runToEnd(engine, tenantId, "reaction");
    const run = opts.fake.runs.get(ref.experimentId)!;
    run.status = "stopped"; run.partial = true;
    expect((await engine.getStatus(ref)).status).toBe("complete");
    const r = ResearchResultSchema.parse(await engine.getResults(ref));
    expect(r.confidence.level).toBe("low");
    expect(r.confidence.reasons.at(-1)).toMatch(/partial/);
    run.partial = false;
    expect((await engine.getStatus(ref)).status).toBe("failed");
  });

  it("refuses a result that says it is another model's", async () => {
    const opts = fakeEngineOptions();
    const engine = mirofishEngine(opts);
    const { ref } = await runToEnd(engine, randomUUID(), "reaction");
    (opts.fake.runs.get(ref.experimentId)!.result as { meta: { model_type: string } }).meta.model_type = "market";
    await expect(engine.getResults(ref)).rejects.toThrow();
  });

  it("only talks to an engine service over https, except on this machine or a private service name", () => {
    const make = (baseUrl: string) => mirofishEngine({ baseUrl, token: FAKE_TOKEN, fetch: async () => new Response("{}") });
    const tenantId = randomUUID();
    return Promise.all([
      expect(make("http://engines.example.com").createExperiment(tenantId, "reaction", BRIEF, audience, reaction)).rejects.toThrow(/not configured/),
      expect(make("http://127.0.0.1:8103").createExperiment(tenantId, "reaction", BRIEF, audience, reaction)).rejects.toThrow(/run id/),
      expect(make("http://mirofish:8000").createExperiment(tenantId, "reaction", BRIEF, audience, reaction)).rejects.toThrow(/run id/),
      expect(make("https://engines.example.com").createExperiment(tenantId, "reaction", BRIEF, audience, reaction)).rejects.toThrow(/run id/),
    ]);
  });
});
