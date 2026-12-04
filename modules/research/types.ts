import { z } from "zod";

/**
 * The research module's shared shapes: the four research models, the run stages, what a business sends in, and the
 * standard ResearchResult every engine must return. One shape for all four models, so screens, the sales hand-off
 * (buyer profile) and the learning loop never care which engine ran.
 *
 * Engine names never appear here or in anything a business sees: a business picks a research model by its own name.
 * Which engine runs a model is decided server-side (engine.ts) and only shown in the super admin console.
 */

// ---------- Research models ----------

export const MODEL_TYPES = ["buyer_panel", "scenario_simulation", "social_reaction", "market_simulation"] as const;
export type ModelType = (typeof MODEL_TYPES)[number];

/** What each model is called and does, in the words a business sees. */
export const MODEL_LABELS: Record<ModelType, { name: string; summary: string }> = {
  buyer_panel: { name: "Buyer panel", summary: "Simulated buyers react to your offer one by one, then discuss it as a group." },
  scenario_simulation: { name: "Scenario simulation", summary: "Simulated buyers play out a sales or buying situation step by step." },
  social_reaction: { name: "Social reaction", summary: "Simulated people react to your message and to each other, as they would online." },
  market_simulation: { name: "Market simulation", summary: "A larger simulated market shows which segments take up your offer, and why." },
};

// ---------- Status ----------

/** The working stages, in order. A model may skip stages it doesn't use, but never goes back. */
export const STAGES = ["building_personas", "individual_evaluation", "group_discussion", "adversarial_review", "interviews", "synthesising"] as const;
export type Stage = (typeof STAGES)[number];

/**
 * draft: created, not started. queued: waiting for the background job. complete, failed and cancelled are final.
 * draft and cancelled are the only additions to the requested list: an experiment exists before it is run, and a
 * person who stops a run should see "cancelled", not "failed".
 */
export const STATUSES = ["draft", "queued", ...STAGES, "complete", "failed", "cancelled"] as const;
export type Status = (typeof STATUSES)[number];
export const FINAL: readonly Status[] = ["complete", "failed", "cancelled"];
export const ACTIVE: readonly Status[] = ["queued", ...STAGES];
export const isFinal = (s: Status) => FINAL.includes(s);
export const isActive = (s: Status) => ACTIVE.includes(s);
/** Position in the run, so a later report can never move an experiment backwards. */
export const statusOrder = (s: Status) => STATUSES.indexOf(s);

export const STATUS_LABELS: Record<Status, string> = {
  draft: "Not started", queued: "Queued", building_personas: "Building personas", individual_evaluation: "Individual evaluation",
  group_discussion: "Group discussion", adversarial_review: "Adversarial review", interviews: "Interviews", synthesising: "Synthesising",
  complete: "Complete", failed: "Failed", cancelled: "Cancelled",
};

export type ExperimentStatus = { status: Status; label: string; percent: number; error: string | null; updatedAt: Date };

// ---------- What a business sends in ----------

// Control characters (other than newline and tab) are stripped from everything a business or an engine writes.
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F​-‏‪-‮⁦-⁩]/g;
const clean = (s: string) => s.replace(CONTROL, "").trim();
const text = (min: number, max: number, what: string) =>
  z.string().transform(clean).pipe(z.string().min(min, `${what} needs at least ${min} characters`).max(max, `${what} can be up to ${max} characters`));
const list = (max: number, len: number, what: string) => z.array(text(1, len, what)).max(max, `Up to ${max} ${what.toLowerCase()}`);

export const BriefSchema = text(20, 4000, "The brief");

export const AudienceSchema = z.object({
  description: text(10, 1000, "The audience description"),
  industries: list(10, 80, "Industries").default([]),
  companySizes: list(6, 40, "Company sizes").default([]),
  locations: list(10, 80, "Locations").default([]),
  jobTitles: list(15, 80, "Job titles").default([]),
}).strict();

export const InputsSchema = z.object({
  /** What to compare: offers, prices, headlines or messages. Scores come back per option. */
  options: list(6, 300, "Options").default([]),
  /** Groups to compare. Scores come back per segment when there are no options. */
  segments: list(8, 120, "Segments").default([]),
  /** Specific questions the interviews should ask. */
  questions: list(8, 300, "Questions").default([]),
  personaCount: z.number().int().min(5, "At least 5 personas").max(200, "Up to 200 personas").default(20),
  rounds: z.number().int().min(1, "At least 1 round").max(5, "Up to 5 rounds").default(2),
}).strict();

export type Audience = z.output<typeof AudienceSchema>;
export type Inputs = z.output<typeof InputsSchema>;

export const CreateExperimentSchema = z.object({
  modelType: z.enum(MODEL_TYPES, { message: "Pick a research model" }),
  brief: BriefSchema,
  audience: AudienceSchema,
  inputs: InputsSchema.default(InputsSchema.parse({})),
}).strict();

// ---------- The standard ResearchResult ----------

const Level = z.enum(["low", "medium", "high"]);
const Short = (max: number) => z.string().transform(clean).pipe(z.string().min(1).max(max));
/** Only plain web links: an engine can't slip a javascript: or data: link onto a page. */
const WebLink = z.string().max(2000).refine((u) => { try { const x = new URL(u); return x.protocol === "https:" || x.protocol === "http:"; } catch { return false; } },
  "Evidence links must be http or https");

/** Ranked lists come back best first, numbered 1, 2, 3... with no gaps. */
const ranked = <T extends { rank: number }>(items: T[]) => items.every((x, i) => x.rank === i + 1);

export const STANCE_VALUES = ["strong_yes", "yes", "neutral", "no", "strong_no"] as const;
export type Stance = (typeof STANCE_VALUES)[number];
const StanceEnum = z.enum(STANCE_VALUES);

const Persona = z.object({
  personaId: Short(60),
  summary: Short(400),
  firstReaction: Short(600),
  finalStance: StanceEnum,
  finalPosition: Short(600),
  quote: Short(400),
  objections: z.array(Short(200)).max(8),
  // Optional, for the results page (added after PR 31; older results simply don't have them).
  /** Which audience segment this persona stands for. */
  segment: Short(120).optional(),
  /** Stance before any group discussion. */
  initialStance: StanceEnum.optional(),
  /** The persona's full reasoning, as plain text. */
  reasoning: Short(4000).optional(),
  /** The interview, question by question. */
  interview: z.array(z.object({ question: Short(300), answer: Short(1500) })).max(12).optional(),
});

/** The levers desired-outcome mode can pull. */
export const LEVERS = ["message", "offer", "price", "feature", "audience", "timing"] as const;
export type Lever = (typeof LEVERS)[number];
const StanceCounts = z.object(Object.fromEntries(STANCE_VALUES.map((s) => [s, z.number().int().min(0)])) as Record<Stance, z.ZodNumber>);

const Theme = z.object({
  rank: z.number().int().min(1),
  label: Short(120),
  detail: Short(600),
  /** Share of personas who raised it, 0 to 1. */
  frequency: z.number().min(0).max(1),
  severity: Level,
});

export const ResearchResultSchema = z.object({
  /** One sentence. */
  verdict: Short(300).refine((v) => (v.match(/[.!?](\s|$)/g) ?? []).length <= 1, "The verdict must be one sentence"),
  confidence: z.object({ level: Level, reasons: z.array(Short(300)).min(1).max(5) }),
  scores: z.array(z.object({
    kind: z.enum(["option", "segment"]),
    label: Short(300),
    /** 0 to 100. */
    score: z.number().min(0).max(100),
    /** How many personas scored it. */
    n: z.number().int().min(0),
  })).min(1).max(20),
  personaReactions: z.array(Persona).min(1).max(50),
  themes: z.array(Theme).max(15).refine(ranked, "Themes must be ranked 1, 2, 3..."),
  objections: z.array(Theme).max(15).refine(ranked, "Objections must be ranked 1, 2, 3..."),
  segments: z.object({
    best: z.array(z.object({ segment: Short(120), score: z.number().min(0).max(100), why: Short(400) })).min(1).max(5),
    worst: z.array(z.object({ segment: Short(120), score: z.number().min(0).max(100), why: Short(400) })).min(1).max(5),
  }),
  recommendations: z.array(z.object({
    rank: z.number().int().min(1),
    change: Short(300),
    why: Short(600),
    expectedImpact: Level,
    /** Which lever the change pulls (optional; desired-outcome mode only proposes changes that have one). */
    lever: z.enum(LEVERS).optional(),
    /** The concrete new wording, offer or value to try, when the change is specific enough to test as is. */
    proposal: Short(600).optional(),
  })).min(1).max(10).refine(ranked, "Recommendations must be ranked 1, 2, 3..."),
  /**
   * How opinion moved: stance counts per round, first round first (optional). The Social reaction model sends every
   * round; the others send "Before discussion" and "After discussion".
   */
  opinionShift: z.array(z.object({ round: z.number().int().min(0).max(100), label: Short(60), counts: StanceCounts })).min(2).max(20)
    .refine((xs) => xs.every((x, i) => i === 0 || x.round > xs[i - 1].round), "Opinion rounds must be in order").optional(),
  suggestedTests: z.array(z.object({
    name: Short(120),
    method: z.enum(["landing_page", "cold_email", "ad", "call_script", "pricing_page", "survey", "interview", "other"]),
    hypothesis: Short(400),
    successMetric: Short(200),
    effort: Level,
  })).min(1).max(8),
  /** Who sales should go after (feeds prospect search). Plain words, mapped onto search filters by the sales module. */
  buyerProfile: z.object({
    industries: z.array(Short(80)).max(10),
    companySize: z.object({ minEmployees: z.number().int().min(1), maxEmployees: z.number().int().min(1).nullable(), label: Short(40) })
      .refine((s) => s.maxEmployees === null || s.maxEmployees >= s.minEmployees, "Company size range is the wrong way round"),
    locations: z.array(Short(80)).max(10),
    jobTitles: z.array(Short(80)).min(1).max(15),
    signals: z.array(z.object({ kind: z.enum(["hiring", "expanding", "website", "tech", "funding", "other"]), detail: Short(200) })).max(10),
  }),
  evidence: z.array(z.object({
    id: Short(20),
    title: Short(200),
    url: WebLink.nullable(),
    kind: z.enum(["web", "document", "dataset", "business_data", "simulation"]),
  })).min(1).max(30),
  runMetadata: z.object({
    modelType: z.enum(MODEL_TYPES),
    /** Server and super admin only: removed from what a business sees (businessView). */
    engine: Short(40),
    engineCommit: Short(64),
    llmModel: Short(80),
    personaCount: z.number().int().min(1).max(10_000),
    rounds: z.number().int().min(1).max(100),
    tokens: z.object({ prompt: z.number().int().min(0), completion: z.number().int().min(0), total: z.number().int().min(0) })
      .refine((t) => t.total === t.prompt + t.completion, "Token total must add up"),
    cost: z.object({ amountCents: z.number().int().min(0), currency: z.string().regex(/^[A-Z]{3}$/) }),
    durationMs: z.number().int().min(0),
  }),
});

export type ResearchResult = z.output<typeof ResearchResultSchema>;
export type ResearchResultInput = z.input<typeof ResearchResultSchema>;

/** Checks an engine's answer. Engines are outside our trust boundary, so every result is checked before it is stored. */
export function validateResult(raw: unknown): { ok: true; result: ResearchResult } | { ok: false; issues: string[] } {
  const r = ResearchResultSchema.safeParse(raw);
  if (r.success) return { ok: true, result: r.data };
  return { ok: false, issues: r.error.issues.slice(0, 10).map((i) => `${i.path.join(".") || "result"}: ${i.message}`) };
}

/**
 * What a business sees: the same result without the engine, its commit, the LLM model or the platform's own cost
 * (rule 4: provider names only in the super admin console; a business pays in credits, not our cost price).
 */
export type BusinessResult = Omit<ResearchResult, "runMetadata"> & { runMetadata: Omit<ResearchResult["runMetadata"], "engine" | "engineCommit" | "llmModel" | "cost"> };
export function businessView(r: ResearchResult): BusinessResult {
  const m = r.runMetadata;
  return { ...r, runMetadata: { modelType: m.modelType, personaCount: m.personaCount, rounds: m.rounds, tokens: m.tokens, durationMs: m.durationMs } };
}
