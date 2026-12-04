import { describe, it, expect } from "vitest";
import { randomUUID } from "node:crypto";
import { ENGINE_FACTORIES } from "@/modules/research/engine";
import {
  CreateExperimentSchema, MarketInputsSchema, MODEL_TYPES, MODEL_LABELS, ReactionInputsSchema, validateResult, AudienceSchema, InputsSchema,
} from "@/modules/research/types";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type J = any;

const BRIEF = "From 1 March our monthly bookkeeping plan goes from $149 to $179 for all existing and new clients.";
const audience = { description: "Owners of small service businesses that use a bookkeeper", jobTitles: ["Owner"] };

const reactionInputs = (over: J = {}) => ({
  announcementType: "price_rise",
  stakeholders: [
    { kind: "customers", label: "Existing clients", weight: "high" },
    { kind: "employees", label: "Bookkeepers", weight: "medium" },
    { kind: "competitors", label: "Local firms", weight: "low" },
  ],
  ...over,
});
const marketInputs = (over: J = {}) => ({
  product: { name: "Acme Books", category: "Bookkeeping software", sells: "b2b", price: { amount: 49, currency: "USD", period: "monthly" } },
  markets: [
    { name: "Kenya", kind: "country", countryCode: "KE" },
    { name: "Lagos", kind: "city", countryCode: "NG" },
    { name: "Ghana", kind: "country", countryCode: "GH" },
  ],
  ...over,
});

describe("research models", () => {
  it("are the four business-facing models, with Reaction and Market replacing the generic two", () => {
    expect(MODEL_TYPES).toContain("reaction");
    expect(MODEL_TYPES).toContain("market");
    expect(MODEL_TYPES).not.toContain("social_reaction");
    expect(MODEL_TYPES).not.toContain("market_simulation");
    expect(MODEL_LABELS.reaction.name).toBe("Reaction");
    expect(MODEL_LABELS.market.name).toBe("Market");
  });
});

describe("Reaction inputs", () => {
  it("fills the defaults", () => {
    const p = ReactionInputsSchema.parse(reactionInputs());
    expect(p.rounds).toBe(5);
    expect(p.personaCount).toBe(60);
    expect(p.channels).toEqual(["social"]);
    expect(p.seedDocuments).toEqual([]);
    expect(p.competitors).toEqual([]);
  });

  it.each([
    ["no stakeholders", { stakeholders: [] }],
    ["seven stakeholder groups", { stakeholders: Array.from({ length: 7 }, (_, i) => ({ kind: "other", label: `G${i}`, weight: "low" })) }],
    ["two groups with the same label", { stakeholders: [{ kind: "customers", label: "Clients", weight: "low" }, { kind: "media", label: "clients", weight: "low" }] }],
    ["an unknown announcement type", { announcementType: "rumour" }],
    ["two rounds", { rounds: 2 }],
    ["eleven rounds", { rounds: 11 }],
    ["ten people", { personaCount: 10 }],
    ["six seed documents", { seedDocuments: Array.from({ length: 6 }, (_, i) => ({ title: `D${i}`, text: "x" })) }],
    ["five channels", { channels: ["press", "social", "email", "website", "internal"] }],
  ])("refuses %s", (_l, over) => {
    expect(ReactionInputsSchema.safeParse(reactionInputs(over)).success).toBe(false);
  });

  it("allows seed documents up to 60,000 characters in total and refuses one more, naming the field", () => {
    const docs = (extra: number) => [
      { title: "A", text: "a".repeat(20_000) }, { title: "B", text: "b".repeat(20_000) }, { title: "C", text: "c".repeat(20_000 - 1 + extra) },
    ];
    expect(ReactionInputsSchema.safeParse(reactionInputs({ seedDocuments: docs(1) })).success).toBe(true);
    // 20,000 is the per-document cap, so go over the total with a fourth document instead.
    const over = ReactionInputsSchema.safeParse(reactionInputs({ seedDocuments: [...docs(1), { title: "D", text: "d" }] }));
    expect(over.success).toBe(false);
    expect(over.error!.issues[0].path).toEqual(["seedDocuments"]);
  });

  it("cleans control characters from seed documents", () => {
    const p = ReactionInputsSchema.parse(reactionInputs({ seedDocuments: [{ title: "Note\u0007", text: "Hello‮ there" }] }));
    expect(p.seedDocuments[0]).toEqual({ title: "Note", text: "Hello there" });
  });
});

describe("Market inputs", () => {
  it("fills the defaults", () => {
    const p = MarketInputsSchema.parse(marketInputs());
    expect(p.horizonMonths).toBe(24);
    expect(p.personaCount).toBe(40);
  });

  it.each([
    ["one market", { markets: [{ name: "Kenya", kind: "country", countryCode: "KE" }] }],
    ["eleven markets", { markets: Array.from({ length: 11 }, (_, i) => ({ name: `City ${i}`, kind: "city", countryCode: "KE" })) }],
    ["the same market twice", { markets: [{ name: "Kenya", kind: "country", countryCode: "KE" }, { name: "kenya", kind: "country", countryCode: "ke" }] }],
    ["a three-letter country code", { markets: [{ name: "Kenya", kind: "country", countryCode: "KEN" }, { name: "Ghana", kind: "country", countryCode: "GH" }] }],
    ["a zero price", { product: { ...marketInputs().product, price: { amount: 0, currency: "USD", period: "monthly" } } }],
    ["a made-up currency code", { product: { ...marketInputs().product, price: { amount: 5, currency: "usd", period: "monthly" } } }],
    ["an 18-month horizon", { horizonMonths: 18 }],
    ["150 agents per market", { personaCount: 150 }],
  ])("refuses %s", (_l, over) => {
    expect(MarketInputsSchema.safeParse(marketInputs(over)).success).toBe(false);
  });

  it("upper-cases country codes", () => {
    const p = MarketInputsSchema.parse(marketInputs({ markets: [{ name: "Kenya", kind: "country", countryCode: "ke" }, { name: "Ghana", kind: "country", countryCode: "gh" }] }));
    expect(p.markets.map((m) => m.countryCode)).toEqual(["KE", "GH"]);
  });
});

describe("creating an experiment", () => {
  it("takes each model's own inputs", () => {
    expect(CreateExperimentSchema.parse({ modelType: "reaction", brief: BRIEF, audience, inputs: reactionInputs() }).modelType).toBe("reaction");
    expect(CreateExperimentSchema.parse({ modelType: "market", brief: BRIEF, audience, inputs: marketInputs() }).modelType).toBe("market");
    expect(CreateExperimentSchema.parse({ modelType: "buyer_panel", brief: BRIEF, audience }).inputs).toEqual(InputsSchema.parse({}));
  });

  it("refuses another model's inputs", () => {
    expect(CreateExperimentSchema.safeParse({ modelType: "reaction", brief: BRIEF, audience, inputs: marketInputs() }).success).toBe(false);
    expect(CreateExperimentSchema.safeParse({ modelType: "market", brief: BRIEF, audience, inputs: reactionInputs() }).success).toBe(false);
    expect(CreateExperimentSchema.safeParse({ modelType: "reaction", brief: BRIEF, audience }).success).toBe(false);
  });
});

// ---------- Result blocks ----------

async function base(model = "buyer_panel"): Promise<J> {
  let t = Date.UTC(2026, 11, 4);
  const e = ENGINE_FACTORIES.mock({ now: () => t });
  const tenantId = randomUUID();
  const id = await e.createExperiment(tenantId, "buyer_panel", BRIEF, AudienceSchema.parse(audience), InputsSchema.parse({ options: ["A", "B"] }));
  t += 3_600_000;
  const r = structuredClone(await e.getResults({ tenantId, experimentId: id })) as J;
  r.runMetadata.modelType = model;
  return r;
}

const reactionBlock = (rounds = 2): J => ({
  announcementType: "price_rise",
  riskLevel: "high",
  riskReasons: ["Long-standing clients feel the rise breaks an unspoken promise."],
  groups: [
    { label: "Existing clients", kind: "customers", startSentiment: -10, endSentiment: -40, shares: { positive: 0.1, neutral: 0.3, negative: 0.6 }, summary: "Angry about timing.", topConcerns: ["Timing"], likelyActions: ["Ask for a discount"] },
    { label: "Bookkeepers", kind: "employees", startSentiment: 10, endSentiment: 20, shares: { positive: 0.5, neutral: 0.4, negative: 0.1 }, summary: "Relieved.", topConcerns: [], likelyActions: [] },
  ],
  timeline: Array.from({ length: rounds + 1 }, (_, i) => ({
    round: i, label: `Round ${i}`, sentiment: -10 - i * 5, groups: [{ group: "Existing clients", sentiment: -10 - i * 10 }, { group: "Bookkeepers", sentiment: 10 }], volume: 40 + i * 10, event: "Clients compare notes.",
  })),
  narratives: [{ rank: 1, label: "Greedy timing", detail: "Rise lands before tax season.", originGroup: "Existing clients", reach: 0.6, sentiment: -50, trend: "rising", exampleQuote: "Of course, right before tax season." }],
  influencers: [{ rank: 1, group: "Existing clients", role: "A long-time client who runs a local business network", influence: 80, stance: "negative", why: "Many peers follow their lead." }],
  backlash: { level: "high", triggers: ["No notice"], earlyWarningSigns: ["Cancellation questions"] },
  competitorResponses: [{ competitor: "Local firms", move: "Offer a price lock", likelihood: "medium", counter: "Lock current clients for 6 months" }],
  messaging: [{ rank: 1, group: "Existing clients", message: "Your price stays the same until June.", why: "Removes the timing complaint.", avoid: ["inflation"] }],
});

const marketBlock = (): J => ({
  horizonMonths: 24,
  price: { amount: 49, currency: "USD", period: "monthly", yearlyUsd: 588 },
  markets: [
    {
      rank: 1, name: "Kenya", kind: "country", countryCode: "KE", score: 72, verdict: "enter_now",
      reasons: [{ text: "Internet use is high for the region.", basis: "figure", evidenceId: "WB-KE" }, { text: "Simulated owners adopted fast.", basis: "simulation" }],
      dimensions: Object.fromEntries(["purchasing", "affordability", "culturalFit", "techReadiness", "distribution", "regulation", "growth"].map((d) => [d, { score: 60, basis: "ai_judgement" }])),
      adoption: [{ month: 3, percent: 1 }, { month: 6, percent: 3 }],
      entryStrategy: { mode: "online_only", firstSteps: ["Partner with M-Pesa resellers"], channels: ["WhatsApp"], pricingAdvice: "Offer a local-currency plan." },
      prioritySegments: [{ segment: "Nairobi service firms", why: "Most digital." }],
      localisation: [{ area: "payments", need: "Mobile money" }],
      economicRisks: [{ risk: "Currency swings", level: "medium", basis: "figure" }],
      figures: [{ indicator: "IT.NET.USER.ZS", label: "Internet users", value: 40, unit: "% of population", year: 2023, evidenceId: "WB-KE", countryLevel: false }],
    },
    {
      rank: 2, name: "Ghana", kind: "country", countryCode: "GH", score: 55, verdict: "enter_later",
      reasons: [{ text: "Smaller simulated uptake.", basis: "simulation" }],
      dimensions: Object.fromEntries(["purchasing", "affordability", "culturalFit", "techReadiness", "distribution", "regulation", "growth"].map((d) => [d, { score: 50, basis: "ai_judgement" }])),
      adoption: [{ month: 3, percent: 0.5 }],
      entryStrategy: { mode: "partner", firstSteps: [], channels: [], pricingAdvice: "Same price." },
      prioritySegments: [], localisation: [], economicRisks: [], figures: [],
    },
  ],
  crossMarketNotes: [],
});

const issues = (r: unknown) => { const v = validateResult(r); return v.ok ? [] : v.issues; };

async function reactionResult(): Promise<J> {
  const r = await base("reaction");
  r.runMetadata.rounds = 2;
  r.buyerProfile = null;
  r.reaction = reactionBlock(2);
  return r;
}
async function marketResult(): Promise<J> {
  const r = await base("market");
  r.evidence.push({ id: "WB-KE", title: "World Bank, World Development Indicators: Kenya", url: "https://data.worldbank.org/country/KE", kind: "dataset" });
  r.market = marketBlock();
  return r;
}

describe("Reaction result block", () => {
  it("accepts a good reaction result with no buyer profile", async () => { expect(issues(await reactionResult())).toEqual([]); });

  it.each([
    ["no reaction block", (r: J) => { delete r.reaction; }],
    ["a buyer profile", async (r: J) => { r.buyerProfile = (await base()).buyerProfile; }],
    ["a market block as well", (r: J) => { r.market = marketBlock(); }],
    ["shares that don't add up", (r: J) => { r.reaction.groups[0].shares.positive = 0.5; }],
    ["a sentiment below -100", (r: J) => { r.reaction.groups[0].endSentiment = -120; }],
    ["a timeline one point short", (r: J) => { r.reaction.timeline.pop(); }],
    ["narratives out of rank", (r: J) => { r.reaction.narratives[0].rank = 2; }],
    ["an unknown risk level", (r: J) => { r.reaction.riskLevel = "extreme"; }],
    ["an influencer with a name field", (r: J) => { r.reaction.influencers[0].name = "Jane Doe"; }],
  ])("rejects %s", async (_l, spoil) => {
    const r = await reactionResult();
    await spoil(r);
    expect(issues(r).length).toBeGreaterThan(0);
  });
});

describe("Market result block", () => {
  it("accepts a good market result", async () => { expect(issues(await marketResult())).toEqual([]); });

  it("accepts no buyer profile (B2C, or no job titles)", async () => {
    const r = await marketResult();
    r.buyerProfile = null;
    expect(issues(r)).toEqual([]);
  });

  it.each([
    ["no market block", (r: J) => { delete r.market; }],
    ["a figure reason without an evidence id", (r: J) => { delete r.market.markets[0].reasons[0].evidenceId; }],
    ["a figure reason citing evidence that isn't there", (r: J) => { r.market.markets[0].reasons[0].evidenceId = "WB-ZZ"; }],
    ["a figure citing evidence that isn't there", (r: J) => { r.market.markets[0].figures[0].evidenceId = "WB-ZZ"; }],
    ["markets out of rank", (r: J) => { r.market.markets[1].rank = 3; }],
    ["an unknown verdict", (r: J) => { r.market.markets[0].verdict = "maybe"; }],
    ["a dimension missing", (r: J) => { delete r.market.markets[0].dimensions.regulation; }],
    ["an unknown basis", (r: J) => { r.market.markets[0].reasons[1].basis = "gut_feel"; }],
    ["two evidence items with the same id", (r: J) => { r.evidence.push({ id: "WB-KE", title: "Copy", url: null, kind: "web" }); }],
  ])("rejects %s", async (_l, spoil) => {
    const r = await marketResult();
    spoil(r);
    expect(issues(r).length).toBeGreaterThan(0);
  });
});

describe("other models", () => {
  it("still need a buyer profile, and carry no reaction or market block", async () => {
    const r = await base();
    expect(issues(r)).toEqual([]);
    expect(issues({ ...r, buyerProfile: null }).length).toBeGreaterThan(0);
    expect(issues({ ...r, reaction: reactionBlock() }).length).toBeGreaterThan(0);
  });
});
