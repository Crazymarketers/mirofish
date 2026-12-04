import { createHash, randomBytes } from "node:crypto";
import { EngineNotFound, type EngineOptions, type EngineRef, type EngineStatus, type ResearchEngine } from "../contract";
import { MODEL_TYPES, MODEL_LABELS, type Audience, type Inputs, type ModelType, type ResearchResultInput, type Stage } from "../types";

/**
 * Demo engine: realistic made-up results in the standard ResearchResult shape, with no network, no LLM and no cost, so
 * the research screens can be built and tested before the engine services exist. Every result says plainly that it is
 * demo data (low confidence, a "Demo data" source), so it can never pass for real research.
 *
 * Stateless, like a Worker: the engine id carries everything the result needs (never shown to anyone), and progress is
 * worked out from the time the experiment was created. The same experiment always gives the same result.
 */

export const MOCK_DURATION_MS = 120_000;

/** The stages each model goes through. Models skip stages they don't use, as the real engines will. */
export const MOCK_STAGES: Record<ModelType, readonly Stage[]> = {
  buyer_panel: ["building_personas", "individual_evaluation", "group_discussion", "adversarial_review", "interviews", "synthesising"],
  scenario_simulation: ["building_personas", "individual_evaluation", "adversarial_review", "interviews", "synthesising"],
  social_reaction: ["building_personas", "individual_evaluation", "group_discussion", "synthesising"],
  market_simulation: ["building_personas", "individual_evaluation", "group_discussion", "adversarial_review", "synthesising"],
};

type State = {
  v: 1; t: string; m: ModelType; s: number; c: number;
  o: string[]; g: string[]; pc: number; r: number;
  a: { i: string[]; z: string[]; l: string[]; j: string[] };
};

const encode = (s: State) => "rx_" + Buffer.from(JSON.stringify(s)).toString("base64url");
function decode(ref: EngineRef): State {
  if (!ref.experimentId.startsWith("rx_")) throw new EngineNotFound();
  let s: State;
  try { s = JSON.parse(Buffer.from(ref.experimentId.slice(3), "base64url").toString("utf8")); } catch { throw new EngineNotFound(); }
  if (s?.v !== 1 || s.t !== ref.tenantId || !MODEL_TYPES.includes(s.m)) throw new EngineNotFound();
  return s;
}

/** Small seeded random numbers, so the same experiment always reads the same. */
function rng(seed: number) {
  let x = seed >>> 0 || 1;
  const next = () => { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return x / 4294967296; };
  return {
    next,
    int: (lo: number, hi: number) => lo + Math.floor(next() * (hi - lo + 1)),
    pick: <T>(xs: readonly T[]) => xs[Math.floor(next() * xs.length)],
    shuffle: <T>(xs: readonly T[]) => { const a = [...xs]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(next() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; },
  };
}

const plain = (s: string, n = 80) => { const t = s.replace(/[.!?]+/g, "").replace(/\s+/g, " ").trim(); return t.length > n ? t.slice(0, n - 1).trimEnd() + "…" : t; };

const OBJECTIONS = [
  { label: "Price feels high for a small team", detail: "Buyers compare the monthly price with a part-time hire and want the saving spelled out.", severity: "high" },
  { label: "Worried it won't fit current tools", detail: "They need to know it works with the scheduling and phone systems they already use.", severity: "high" },
  { label: "Not sure customers will trust it", detail: "Some fear an automated answer will feel cold to long-standing customers.", severity: "medium" },
  { label: "Setup time", detail: "They can't spare staff for a long setup and want to be live within a week.", severity: "medium" },
  { label: "Locked into a long contract", detail: "Annual terms make them nervous until they have seen results.", severity: "medium" },
  { label: "Where the data goes", detail: "They ask who can see customer details and how long they are kept.", severity: "high" },
  { label: "Wants proof from a business like theirs", detail: "A case study from a similar business would move them more than any feature list.", severity: "low" },
  { label: "Staff may push back", detail: "Front-line staff might see it as a threat rather than help.", severity: "low" },
] as const;

const THEMES = [
  { label: "Missed revenue is the real pain", detail: "Most personas could name work they lost last month because nobody followed up in time.", severity: "high" },
  { label: "Speed to value matters more than features", detail: "Buyers care about the first week, not the roadmap.", severity: "medium" },
  { label: "Trust is earned with proof", detail: "Named customers and real numbers beat claims.", severity: "medium" },
  { label: "Owners and managers buy for different reasons", detail: "Owners talk about revenue; managers talk about workload and fewer interruptions.", severity: "low" },
  { label: "Monthly terms lower the barrier", detail: "A cancel-any-time option makes a first yes much easier.", severity: "medium" },
  { label: "Peers drive the decision", detail: "Several would ask a peer or their industry group before buying.", severity: "low" },
] as const;

const FIRST = [
  "Interesting, but I need to see what it costs against what I lose today.",
  "This solves a problem I have every single week.",
  "I like the idea, I'm just not sure my team would use it.",
  "We tried something like this before and it didn't stick.",
  "If it really works with our current system, I'm in.",
  "Sounds good on paper. Show me a business like mine using it.",
];
const QUOTES = [
  "If it pays for itself in the first month, I don't need convincing.",
  "My biggest worry is the setup, not the price.",
  "I'd want to try it for a few weeks before I sign anything long.",
  "Our customers are loyal; I can't risk annoying them.",
  "Honestly, anything that stops the phone ringing during busy hours is worth a look.",
  "I'd ask two people I trust before I buy this.",
];
const STANCES = ["strong_yes", "yes", "yes", "neutral", "neutral", "no", "strong_no"] as const;
const POSITION: Record<(typeof STANCES)[number], string> = {
  strong_yes: "Would buy now and recommend it to peers.",
  yes: "Would buy after a short trial.",
  neutral: "Open to it, but needs proof from a similar business first.",
  no: "Not now; the price and setup outweigh the benefit today.",
  strong_no: "Would not buy; doesn't trust it with customers.",
};
const DEFAULT_TITLES = ["Owner", "Operations manager", "Office manager"];
const SIZE = /(\d[\d,]*)\s*[–-]\s*(\d[\d,]*)/;

function companySize(sizes: string[]) {
  const m = sizes.map((s) => s.match(SIZE)).find(Boolean);
  if (!m) return { minEmployees: 11, maxEmployees: 200, label: "11–200" };
  const lo = Number(m[1].replace(/,/g, "")) || 1, hi = Number(m[2].replace(/,/g, "")) || lo;
  return { minEmployees: Math.max(1, Math.min(lo, hi)), maxEmployees: Math.max(lo, hi), label: `${Math.min(lo, hi)}–${Math.max(lo, hi)}` };
}

type Shifty = { initialStance: (typeof STANCES)[number]; finalStance: (typeof STANCES)[number] };
const countOf = (xs: (typeof STANCES)[number][]) => ({ strong_yes: 0, yes: 0, neutral: 0, no: 0, strong_no: 0, ...Object.fromEntries(
  ["strong_yes", "yes", "neutral", "no", "strong_no"].map((k) => [k, xs.filter((x) => x === k).length])) });
/** Social reaction: a timeline across rounds (each persona moves one step at a time). Others: before and after. */
function shift(m: ModelType, rounds: number, ps: Shifty[]) {
  const order = ["strong_no", "no", "neutral", "yes", "strong_yes"] as const;
  const before = { round: 0, label: "Before discussion", counts: countOf(ps.map((p) => p.initialStance)) };
  const after = (round: number, label: string) => ({ round, label, counts: countOf(ps.map((p) => p.finalStance)) });
  if (m !== "social_reaction" || rounds < 2) return [before, after(1, "After discussion")];
  const mid = Array.from({ length: rounds - 1 }, (_, i) => ({ round: i + 1, label: `Round ${i + 1}`, counts: countOf(ps.map((p) => {
    const a = order.indexOf(p.initialStance as never), b = order.indexOf(p.finalStance as never);
    const step = Math.round(a + ((b - a) * (i + 1)) / rounds);
    return order[step];
  })) }));
  return [before, ...mid, after(rounds, `Round ${rounds}`)];
}

function build(s: State, durationMs: number): ResearchResultInput {
  const r = rng(s.s);
  const titles = s.a.j.length ? s.a.j : DEFAULT_TITLES;
  const where = s.a.l.length ? s.a.l : ["your main market"];
  const industry = s.a.i[0] ?? "your industry";
  const label = MODEL_LABELS[s.m].name.toLowerCase();

  // Scores: per option when there are options, else per segment, else per job title.
  const kind = s.o.length ? "option" as const : "segment" as const;
  const labels = s.o.length ? s.o : s.g.length ? s.g : titles.slice(0, 4);
  const scores = labels.map((l) => ({ kind, label: l, score: r.int(38, 86), n: s.pc }));
  const best = [...scores].sort((a, b) => b.score - a.score)[0];

  // Personas: up to 12 shown, whatever the panel size.
  const objectionPool = r.shuffle(OBJECTIONS).slice(0, 5);
  const personaSegs = s.g.length ? s.g : titles;
  const personaReactions = Array.from({ length: Math.min(s.pc, 12) }, (_, i) => {
    const stance = r.pick(STANCES);
    const objs = r.shuffle(objectionPool).slice(0, r.int(1, 3));
    const title = titles[i % titles.length];
    const initial = r.pick(STANCES);
    const first = r.pick(FIRST);
    return {
      segment: personaSegs[i % personaSegs.length],
      initialStance: initial,
      reasoning: `Demo reasoning. Started at "${initial.replace("_", " ")}": ${first} After hearing the group, ended at "${stance.replace("_", " ")}". Main concern: ${objs[0].label.toLowerCase()}.`,
      interview: [
        { question: "What would make you say yes today?", answer: `Seeing ${objs[0].label.toLowerCase().replace(/^worried /, "")} handled, ideally by a business like mine.` },
        { question: "What did the group change for you?", answer: stance === initial ? "Not much; I held my view." : "Hearing how others use it moved me." },
      ],
      personaId: `P${String(i + 1).padStart(2, "0")}`,
      summary: `${title} at a ${r.pick(["small", "growing", "busy", "two-site", "family-run"])} ${industry.toLowerCase()} business in ${r.pick(where)}.`,
      firstReaction: first,
      finalStance: stance,
      finalPosition: POSITION[stance],
      quote: r.pick(QUOTES),
      objections: objs.map((o) => o.label),
    };
  });

  // Objections ranked by severity, then by how many personas raised them.
  const sev = { high: 3, medium: 2, low: 1 } as const;
  const objections = objectionPool
    .map((o) => ({ ...o, frequency: Math.round((personaReactions.filter((p) => p.objections.includes(o.label)).length / personaReactions.length) * 100) / 100 }))
    .filter((o) => o.frequency > 0)
    .sort((a, b) => sev[b.severity] - sev[a.severity] || b.frequency - a.frequency)
    .map((o, i) => ({ rank: i + 1, label: o.label, detail: o.detail, frequency: o.frequency, severity: o.severity }));
  const themes = r.shuffle(THEMES).slice(0, 4)
    .map((t) => ({ ...t, frequency: Math.round(r.int(25, 90)) / 100 }))
    .sort((a, b) => sev[b.severity] - sev[a.severity] || b.frequency - a.frequency)
    .map((t, i) => ({ rank: i + 1, label: t.label, detail: t.detail, frequency: t.frequency, severity: t.severity }));

  const segs = (s.g.length ? s.g : [...titles.slice(0, 2), ...(s.a.z.length ? s.a.z.map((z) => `${z} staff`) : ["Multi-site businesses", "Solo operators"])]).slice(0, 6);
  const ordered = r.shuffle(segs).map((g) => ({ segment: g, score: r.int(30, 88) })).sort((a, b) => b.score - a.score);
  const half = Math.max(1, Math.floor(ordered.length / 2));
  const topObjection = objections[0]?.label.toLowerCase() ?? "price";

  const prompt = s.pc * s.r * r.int(1400, 2200), completion = s.pc * s.r * r.int(350, 650);
  return {
    verdict: `In this demo ${label}, "${plain(best.label)}" did best with a score of ${best.score} out of 100, mainly with ${plain(titles[0], 40).toLowerCase()}s in ${plain(where[0], 40)}.`,
    confidence: {
      level: "low",
      reasons: [
        "Demo data from the test engine: made up to build and test screens, not a real simulation.",
        `${s.pc} simulated personas over ${s.r} round${s.r === 1 ? "" : "s"}.`,
      ],
    },
    scores,
    personaReactions,
    themes,
    objections,
    segments: {
      best: ordered.slice(0, Math.min(2, half)).map((g) => ({ ...g, why: `Felt the problem most and raised fewer concerns about ${topObjection}.` })),
      worst: ordered.slice(-Math.min(2, ordered.length - half || 1)).reverse().map((g) => ({ ...g, why: `Raised ${topObjection} most often and wanted proof first.` })),
    },
    recommendations: [
      { rank: 1, change: `Answer "${objections[0]?.label ?? "price"}" on the first screen, with a number.`, why: "It was the most serious objection and came up early in most conversations.", expectedImpact: "high" as const,
        lever: "message" as const, proposal: `Lead with a plain answer to "${objections[0]?.label ?? "price"}", backed by one number.` },
      { rank: 2, change: "Add one short case study from a business of the same size and type.", why: "Personas who heard proof from a peer moved towards yes in the group round.", expectedImpact: "high" as const,
        lever: "message" as const, proposal: "Add a three-line case study from a business of the same size and type." },
      { rank: 3, change: "Offer a monthly plan with no long contract for the first three months.", why: "Commitment worries stopped several otherwise positive buyers.", expectedImpact: "medium" as const,
        lever: "offer" as const, proposal: "Monthly plan, cancel any time, for the first three months." },
      { rank: 4, change: "Show the setup steps and how long each takes.", why: "Setup time was a quiet worry for managers rather than owners.", expectedImpact: "low" as const,
        lever: "feature" as const, proposal: "Show the setup steps, with how long each one takes." },
    ],
    opinionShift: shift(s.m, s.r, personaReactions),
    suggestedTests: [
      { name: "Headline test", method: "landing_page" as const, hypothesis: `Leading with "${plain(best.label, 60)}" lifts sign-ups against the current page.`, successMetric: "Sign-up rate up by a fifth or more over two weeks", effort: "low" as const },
      { name: "Objection-first email", method: "cold_email" as const, hypothesis: `Naming "${plain(objections[0]?.label ?? "price", 60)}" in line one raises replies.`, successMetric: "Reply rate up by a quarter on 200 sends", effort: "low" as const },
      { name: "Discovery call script", method: "call_script" as const, hypothesis: "Asking about missed work in the first minute lengthens calls and books more demos.", successMetric: "Demo booked on one call in five", effort: "medium" as const },
    ],
    buyerProfile: {
      industries: s.a.i.slice(0, 10),
      companySize: companySize(s.a.z),
      locations: s.a.l.slice(0, 10),
      jobTitles: titles.slice(0, 15),
      signals: [
        { kind: "hiring" as const, detail: `Hiring for front-line roles such as ${plain(titles[titles.length - 1], 40).toLowerCase()}` },
        { kind: "expanding" as const, detail: "Opening a new location or adding services" },
        { kind: "website" as const, detail: "Website has no online booking or chat" },
      ],
    },
    evidence: [
      { id: "E1", title: "Demo data: generated by the test engine", url: null, kind: "simulation" as const },
      { id: "E2", title: "Your brief and audience", url: null, kind: "business_data" as const },
      { id: "E3", title: "Sample web source (demo link)", url: "https://example.com/research/sample-source", kind: "web" as const },
    ],
    runMetadata: {
      modelType: s.m,
      engine: "mock",
      engineCommit: "mock-0000000",
      llmModel: "mock-llm",
      personaCount: s.pc,
      rounds: s.r,
      tokens: { prompt, completion, total: prompt + completion },
      cost: { amountCents: 0, currency: "USD" },
      durationMs,
    },
  };
}

export function mockEngine(o: EngineOptions & { durationMs?: number } = {}): ResearchEngine {
  const now = o.now ?? Date.now;
  const durationMs = o.durationMs ?? MOCK_DURATION_MS;
  const status = (s: State): EngineStatus => {
    const frac = Math.max(0, now() - s.c) / durationMs;
    if (frac >= 1) return { status: "complete", percent: 100 };
    const stages = MOCK_STAGES[s.m];
    return { status: stages[Math.min(stages.length - 1, Math.floor(frac * stages.length))], percent: Math.min(99, Math.floor(frac * 100)) };
  };
  return {
    key: "mock",
    modelTypes: MODEL_TYPES,
    async createExperiment(tenantId: string, modelType: ModelType, brief: string, audience: Audience, inputs: Inputs) {
      if (!MODEL_TYPES.includes(modelType)) throw new Error("Unknown research model");
      // Seeded by the brief plus a random part, so two runs of the same brief differ a little, like real simulations.
      const seed = createHash("sha256").update(brief).update(randomBytes(8)).digest().readUInt32BE(0);
      return encode({
        v: 1, t: tenantId, m: modelType, s: seed, c: now(), o: inputs.options, g: inputs.segments, pc: inputs.personaCount, r: inputs.rounds,
        a: { i: audience.industries, z: audience.companySizes, l: audience.locations, j: audience.jobTitles },
      });
    },
    async run(ref) { decode(ref); },
    async getStatus(ref) { return status(decode(ref)); },
    async getResults(ref) {
      const s = decode(ref);
      if (status(s).status !== "complete") throw new Error("The run hasn't finished yet");
      return build(s, durationMs);
    },
    async cancel() { /* nothing is running anywhere: the research module records the cancel */ },
    async ask(ref, personaIds, question) {
      const st = decode(ref);
      if (status(st).status !== "complete") throw new Error("The run hasn't finished yet");
      const people = build(st, durationMs).personaReactions;
      const chosen = personaIds === "all" ? people.slice(0, 6) : people.filter((p) => personaIds.includes(p.personaId));
      // Demo answers built from each persona's own stance and concern; the question is only echoed as a short topic.
      const topic = plain(question, 60).toLowerCase();
      return chosen.map((p) => ({
        personaId: p.personaId,
        answer: `Demo answer. On "${topic}": ${POSITION[p.finalStance]} My main concern is still ${p.objections[0].toLowerCase()}.`,
      }));
    },
  };
}
