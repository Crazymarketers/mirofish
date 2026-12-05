import "server-only";
import { z } from "zod";
import { assertCan, type Actor } from "@/modules/identity/permissions";
import { onApproved } from "@/modules/marketing";
import { assertWritable, ReadOnlyAccount } from "@/modules/billing/standing";
import { withPlatform, withSystem, withTenant, SYSTEM_USER_ID } from "@/shared/db/tenant";
import type { Queryable } from "@/shared/db/client";
import { audit } from "@/shared/security/audit";
import { publish } from "@/shared/events/outbox";
import { assertCurrentConsent, ConsentRequired } from "@/modules/disclaimer";
import { EngineNotFound, type EngineRef } from "./contract";
import { engineByKey, engineFor, engineKeyFor } from "./engine";
import * as R from "./repo";
import { raiseAlert } from "@/modules/admin/alerts";
import { researchCredits } from "@/modules/billing/ledger";
import { experimentsThisMonth, modelPaused, monthStart, planLimitsFor, type PlanLimits } from "./limits";
import { modelByKey, modelByType, modelName, RESEARCH_MODELS } from "./models";
import { MODEL_TYPES, STAGES, STATUSES } from "./types";
import {
  CreateExperimentSchema, MODEL_LABELS, STATUS_LABELS, businessView, isActive, isFinal, statusOrder, validateResult,
  type BusinessResult, type ExperimentStatus, type ModelType, type ResearchResult, type Status,
} from "./types";

/**
 * The research module: a business runs a brief past one of four research models and gets back one standard
 * ResearchResult, whichever engine ran it.
 *
 * - createExperiment, run, getStatus, getResults and cancel are the contract screens call. The business always comes from
 *   the signed-in person (never from the caller), and every call is checked on the server (research.workspace: owners
 *   and the Marketing department) and runs inside that business's row-level security.
 * - run() only queues. The engine is called by runResearchJobs, from the scheduled job, never while a request waits.
 * - Creating or running an experiment needs the person's acceptance of the current AI simulation disclaimer (modules/disclaimer).
 * - Engines are outside our trust boundary: their answers are checked against ResearchResultSchema before anything is
 *   stored, their error text is never shown, and which engine ran is only shown in the super admin console.
 */
export * from "./types";
export type Result<T = undefined> = { ok: true; message: string; data: T } | { ok: false; error: string; field?: string };
export type Meta = { ip: string; userAgent: string };
export type ExperimentSummary = {
  id: string; modelType: ModelType; modelName: string; briefPreview: string; status: Status; statusLabel: string; percent: number;
  createdBy: string; createdAt: Date; finishedAt: Date | null;
};

/** Runs going at once per business. Keeps one business from filling the engines (and, later, its credits). */
export const MAX_ACTIVE = 3;
/** New experiments per business per hour. */
export const HOURLY_LIMIT = 30;
/** Tries per job before the run is failed. */
export const MAX_ATTEMPTS = 5;
/** A run still going after this long is stopped on the engine and failed. */
export const MAX_RUN_MS = 2 * 3600_000;
const DEFAULT_TIMING = { pollMs: 15_000, retryMs: 30_000 };
let timing = DEFAULT_TIMING;
/** Tests only: no waiting between polls and retries (null puts the normal timing back). */
export function setJobTimingForTests(t: { pollMs: number; retryMs: number } | null) { timing = t ?? DEFAULT_TIMING; }

const NOT_FOUND = "That experiment doesn’t exist.";
/** The engine behind a model is turned off by the platform. Never names the engine. */
const PAUSED = (t: ModelType) => `The ${modelName(t)} model is paused for maintenance. Your draft is saved; try again later.`;
const FAILED = "The research run couldn’t finish. Try running it again.";
const INCOMPLETE = "The research run came back incomplete. Try running it again.";
const TOO_LONG = "The research run took too long and was stopped. Try running it again.";

class Refusal extends Error { constructor(msg: string, public field?: string) { super(msg); } }
const refuse = (msg: string, field?: string): never => { throw new Refusal(msg, field); };
const ok = <T>(data: T, message = "Done"): Result<T> => ({ ok: true, message, data });
type Ctx = { q: Queryable; tenantId: string; userId: string };

/** One business transaction for an owner or the Marketing department. Mistakes the person can fix come back as { ok: false }. */
async function tx<T>(actor: Actor, fn: (c: Ctx) => Promise<Result<T>>): Promise<Result<T>> {
  assertCan(actor, "research.workspace", { tenantId: actor.tenantId });
  const tenantId = actor.tenantId!;
  try {
    return await withTenant({ tenantId, userId: actor.userId, role: actor.role as "owner" }, (q) => fn({ q, tenantId, userId: actor.userId }));
  } catch (e) {
    if (e instanceof Refusal) return e.field ? { ok: false, error: e.message, field: e.field } : { ok: false, error: e.message };
    if (e instanceof z.ZodError) {
      const i = e.issues[0];
      const msg = i?.code === "unrecognized_keys" ? "Some of those details aren’t recognised. Reload the page and try again." : i?.message ?? "Check the details and try again.";
      return { ok: false, error: msg, field: i?.path.join(".") || undefined };
    }
    if (e instanceof ReadOnlyAccount) return { ok: false, error: e.message };
    // field "consent": the screen sends the person to read and accept the AI simulation disclaimer.
    if (e instanceof ConsentRequired) return { ok: false, error: e.message, field: "consent" };
    throw e;
  }
}

const statusOf = (e: R.Experiment): ExperimentStatus => ({ status: e.status, label: STATUS_LABELS[e.status], percent: e.percent, error: e.error, updatedAt: e.updatedAt });
const mustGet = async (c: Ctx, id: string, lock = false) => (await R.get(c.q, c.tenantId, id, lock)) ?? refuse(NOT_FOUND);

// ---------- The contract ----------

/** Saves a new experiment as a draft. Nothing runs until run(). Returns our experiment id. */
export function createExperiment(actor: Actor, meta: Meta, input: z.input<typeof CreateExperimentSchema>): Promise<Result<{ experimentId: string }>> {
  return tx(actor, async (c) => {
    const p = CreateExperimentSchema.parse(input);
    await assertCurrentConsent(c.q, c.tenantId, c.userId);
    await assertWritable(c.q, c.tenantId, actor.role === "owner" ? "owner" : "team");
    if ((await R.createdSince(c.q, c.tenantId, new Date(Date.now() - 3600_000))) >= HOURLY_LIMIT)
      refuse(`Your business has set up ${HOURLY_LIMIT} experiments in the last hour. Try again later.`);
    if (await modelPaused(c.q, p.modelType)) refuse(PAUSED(p.modelType));
    const limits = await planLimitsFor(c.q, c.tenantId);
    if ((await experimentsThisMonth(c.q, c.tenantId)) >= limits.maxExperimentsMonth)
      refuse(`Your plan includes ${limits.maxExperimentsMonth} experiments a month, and you've used them all this month. They reset on the 1st, or change plan in Billing.`);
    if (p.inputs.personaCount > limits.maxPersonas) refuse(`Your plan allows up to ${limits.maxPersonas} personas per run.`, "inputs.personaCount");
    if (p.inputs.rounds > limits.maxRounds) refuse(`Your plan allows up to ${limits.maxRounds} discussion rounds per run.`, "inputs.rounds");
    if (modelByType(p.modelType)?.optionsAreAds && p.inputs.options.length > limits.maxAdsPerTest) refuse(`Your plan allows up to ${limits.maxAdsPerTest} ads per Ad test.`, "inputs.options");
    const id = await R.insert(c.q, c.tenantId, { createdBy: c.userId, modelType: p.modelType, brief: p.brief, audience: p.audience, inputs: p.inputs });
    // The brief and audience are the business's own words: kept out of the audit log and events.
    await audit(c.q, { action: "research.experiment_created", targetType: "research_experiment", targetId: id, ip: meta.ip, userAgent: meta.userAgent,
      metadata: { modelType: p.modelType, personaCount: p.inputs.personaCount, rounds: p.inputs.rounds, options: p.inputs.options.length } });
    await publish(c.q, { type: "research.experiment_created", payload: { experimentId: id, modelType: p.modelType } });
    return ok({ experimentId: id }, "Experiment saved");
  });
}

/** Queues the run and returns straight away. A draft, failed or cancelled experiment can be run (again). */
export function run(actor: Actor, meta: Meta, experimentId: string): Promise<Result<ExperimentStatus>> {
  return tx(actor, async (c) => {
    const e = await mustGet(c, experimentId, true);
    if (isActive(e.status)) refuse("This experiment is already running.");
    if (e.status === "complete") refuse("This experiment has already finished. Copy it to run it again.");
    if (await modelPaused(c.q, e.modelType)) refuse(PAUSED(e.modelType));
    await assertCurrentConsent(c.q, c.tenantId, c.userId);
    await assertWritable(c.q, c.tenantId, actor.role === "owner" ? "owner" : "team");
    // Serialise the limit check per business, so two clicks at once can't both get past it.
    await c.q.query("select pg_advisory_xact_lock(hashtextextended('research.active:' || $1, 0))", [c.tenantId]);
    if ((await R.countActive(c.q, c.tenantId)) >= MAX_ACTIVE) refuse(`You can have up to ${MAX_ACTIVE} research runs going at once. Wait for one to finish, or cancel one.`);
    await R.markQueued(c.q, c.tenantId, e.id);
    await R.enqueue(c.q, c.tenantId, { experimentId: e.id, operation: "start", maxAttempts: MAX_ATTEMPTS });
    await audit(c.q, { action: "research.experiment_run", targetType: "research_experiment", targetId: e.id, ip: meta.ip, userAgent: meta.userAgent, metadata: { modelType: e.modelType } });
    await publish(c.q, { type: "research.experiment_queued", payload: { experimentId: e.id } });
    return ok(statusOf((await R.get(c.q, c.tenantId, e.id))!), "Research run queued");
  });
}

export function getStatus(actor: Actor, experimentId: string): Promise<Result<ExperimentStatus>> {
  return tx(actor, async (c) => ok(statusOf(await mustGet(c, experimentId))));
}

/** The standard result, without engine details. Only once the run is complete. */
export function getResults(actor: Actor, experimentId: string): Promise<Result<BusinessResult>> {
  return tx(actor, async (c) => {
    const e = await mustGet(c, experimentId);
    if (e.status !== "complete" || !e.result) refuse("This experiment hasn’t finished yet, so there are no results to show.");
    return ok(businessView(e.result!));
  });
}

/** Stops a queued or running experiment. The engine is told in the background. */
export function cancel(actor: Actor, meta: Meta, experimentId: string): Promise<Result<ExperimentStatus>> {
  return tx(actor, async (c) => {
    const e = await mustGet(c, experimentId, true);
    if (isFinal(e.status)) refuse("This experiment has already finished, so there’s nothing to cancel.");
    if (e.status === "draft") refuse("This experiment hasn’t been started.");
    await R.finish(c.q, c.tenantId, e.id, { status: "cancelled" });
    if (e.engineRef) await R.enqueue(c.q, c.tenantId, { experimentId: e.id, operation: "cancel", maxAttempts: 3 });
    await audit(c.q, { action: "research.experiment_cancelled", targetType: "research_experiment", targetId: e.id, ip: meta.ip, userAgent: meta.userAgent, metadata: { at: e.status } });
    await publish(c.q, { type: "research.experiment_cancelled", payload: { experimentId: e.id } });
    return ok(statusOf((await R.get(c.q, c.tenantId, e.id))!), "Research run cancelled");
  });
}

/** The business's experiments, newest first: for the research list screen. */
export function listExperiments(actor: Actor): Promise<Result<ExperimentSummary[]>> {
  return tx(actor, async (c) => ok((await R.list(c.q, c.tenantId)).map((e) => ({
    id: e.id, modelType: e.modelType, modelName: MODEL_LABELS[e.modelType].name, briefPreview: e.brief, status: e.status, statusLabel: STATUS_LABELS[e.status],
    percent: e.percent, createdBy: e.createdBy, createdAt: e.createdAt, finishedAt: e.finishedAt,
  }))));
}

// ---------- The research workspace screens ----------

export type LibraryFilter = { search?: string; model?: string; status?: string };
export type LibraryRow = ExperimentSummary & { verdict: string | null };
/** The library: every experiment of the business, searchable by brief, filtered by model and status. */
export function library(actor: Actor, f: LibraryFilter): Promise<Result<LibraryRow[]>> {
  return tx(actor, async (c) => {
    const text = (f.search ?? "").replace(/[\u0000-\u001F\u007F]/g, "").trim().slice(0, 100) || undefined;
    const modelType = MODEL_TYPES.find((m) => m === f.model) ?? modelByKey(f.model)?.modelType;
    const status = STATUSES.find((x) => x === f.status);
    return ok((await R.search(c.q, c.tenantId, { text, modelType, status })).map((e) => ({
      id: e.id, modelType: e.modelType, modelName: modelName(e.modelType), briefPreview: e.brief, status: e.status, statusLabel: STATUS_LABELS[e.status],
      percent: e.percent, createdBy: e.createdBy, createdAt: e.createdAt, finishedAt: e.finishedAt, verdict: e.verdict,
    })));
  });
}

export type StageState = "done" | "now" | "next";
export type Progress = ExperimentStatus & { id: string; modelType: ModelType; modelName: string; briefPreview: string; stages: { key: string; label: string; state: StageState }[]; resultsReady: boolean };
/** Live progress through the run protocol: each stage done, current or still to come. */
export function progress(actor: Actor, experimentId: string): Promise<Result<Progress>> {
  return tx(actor, async (c) => {
    const e = await mustGet(c, experimentId);
    const at = statusOrder(e.status);
    const stages = STAGES.map((k) => {
      const i = statusOrder(k);
      const state: StageState = e.status === "complete" ? "done" : isActive(e.status) && e.status !== "queued" ? (i < at ? "done" : i === at ? "now" : "next") : "next";
      return { key: k, label: STATUS_LABELS[k], state };
    });
    return ok({ ...statusOf(e), id: e.id, modelType: e.modelType, modelName: modelName(e.modelType), briefPreview: e.brief.slice(0, 160), stages, resultsReady: e.status === "complete" });
  });
}

export type CompareRow = {
  id: string; modelName: string; briefPreview: string; finishedAt: Date | null; verdict: string; confidence: "low" | "medium" | "high";
  topOption: { label: string; score: number } | null; topObjection: string | null; bestSegment: string | null; topRecommendation: string | null; personas: number;
};
/** Two or three finished experiments side by side, the same fields for each. No engine, model id or cost. */
export function compare(actor: Actor, ids: string[]): Promise<Result<CompareRow[]>> {
  return tx(actor, async (c) => {
    const unique = [...new Set(ids)];
    if (ids.length < 2 || ids.length > 3 || unique.length !== ids.length) refuse("Pick two or three different experiments to compare.");
    const rows: CompareRow[] = [];
    for (const id of unique) {
      const e = await mustGet(c, id);
      if (e.status !== "complete" || !e.result) refuse("Only finished experiments can be compared.");
      const r = businessView(e.result!);
      const top = [...r.scores].sort((a, b) => b.score - a.score)[0];
      rows.push({
        id: e.id, modelName: modelName(e.modelType), briefPreview: e.brief.slice(0, 160), finishedAt: e.finishedAt, verdict: r.verdict, confidence: r.confidence.level,
        topOption: top ? { label: top.label, score: top.score } : null, topObjection: r.objections[0]?.label ?? null,
        bestSegment: r.segments.best[0]?.segment ?? null, topRecommendation: r.recommendations[0]?.change ?? null, personas: r.runMetadata.personaCount,
      });
    }
    return ok(rows);
  });
}

export type WorkspaceLimits = PlanLimits & { usedThisMonth: number };
/** The plan's research limits and this month's experiments, for the wizard and the model picker. */
export function workspaceLimits(actor: Actor): Promise<Result<WorkspaceLimits>> {
  return tx(actor, async (c) => ok({ ...(await planLimitsFor(c.q, c.tenantId)), usedThisMonth: await experimentsThisMonth(c.q, c.tenantId) }));
}

export type OwnerOverview = {
  experimentsThisMonth: number; experimentsAllTime: number; creditsThisMonth: number; running: number;
  byModel: { name: string; question: string; count: number }[]; recent: ExperimentSummary[];
};
/** The owner's research overview: how much research ran and what it cost. Revenue influenced comes from the learning module's ownerSummary. */
export async function ownerOverview(actor: Actor): Promise<Result<OwnerOverview>> {
  assertCan(actor, "research.owner_summary", { tenantId: actor.tenantId });
  const tenantId = actor.tenantId!;
  return withTenant({ tenantId, userId: actor.userId, role: "owner" }, async (q) => {
    const all = await R.search(q, tenantId, {}, 1000);
    const from = monthStart();
    const credits = await researchCredits(q, tenantId, from, new Date(Date.now() + 60_000));
    return ok({
      experimentsThisMonth: all.filter((e) => e.createdAt >= from).length, experimentsAllTime: all.length, creditsThisMonth: credits,
      running: all.filter((e) => isActive(e.status)).length,
      byModel: RESEARCH_MODELS.map((m) => ({ name: m.name, question: m.question, count: all.filter((e) => e.modelType === m.modelType).length })),
      recent: all.slice(0, 5).map((e) => ({ id: e.id, modelType: e.modelType, modelName: modelName(e.modelType), briefPreview: e.brief, status: e.status, statusLabel: STATUS_LABELS[e.status],
        percent: e.percent, createdBy: e.createdBy, createdAt: e.createdAt, finishedAt: e.finishedAt })),
    });
  });
}

/**
 * For other modules (the sales hand-off): the buyer profile of a complete experiment, read inside the caller's own
 * business transaction, so row-level security decides. Null when it isn't there or isn't finished.
 */
export async function buyerProfileFor(q: Queryable, experimentId: string): Promise<ResearchResult["buyerProfile"] | null> {
  if (!R.isId(experimentId)) return null;
  const r = await q.query<{ p: ResearchResult["buyerProfile"] | null }>(
    "select result->'buyerProfile' p from research.experiments where id = $1 and tenant_id = app.current_tenant() and status = 'complete'", [experimentId]);
  return r.rows[0]?.p ?? null;
}

// ---------- The hand-off to sales and learning ----------

const NO_BUYERS = "This experiment found no buyers to send to sales.";

/**
 * "Send buyer profile to sales": the marketing lead (or owner) approves the experiment's buyer profile for sales. Publishes
 * research.buyer_profile.approved with the profile and playbook seeds; the sales module builds a draft list from it.
 * Audited, and refused once already sent.
 */
export async function sendBuyerProfile(actor: Actor, meta: Meta, experimentId: string): Promise<Result<{ experimentId: string }>> {
  assertCan(actor, "marketing.approve", { tenantId: actor.tenantId });
  try {
    return await withTenant({ tenantId: actor.tenantId!, userId: actor.userId, role: actor.role as "owner" }, async (q) => {
      await sendBuyerProfileIn(q, actor, experimentId, meta);
      return ok({ experimentId }, "Buyer profile sent to sales. A draft buyer list will be ready to review shortly.");
    });
  } catch (e) {
    if (e instanceof Refusal) return { ok: false, error: e.message };
    if (e instanceof ReadOnlyAccount) return { ok: false, error: e.message };
    throw e;
  }
}

/**
 * The same inside the caller's transaction, for the marketing approvals inbox when a lead approves a member's request.
 * The caller has checked marketing.approve; the experiment must belong to the caller's business (RLS and tenant check).
 */
export async function sendBuyerProfileIn(q: Queryable, actor: Actor, experimentId: string, meta: Meta = { ip: "", userAgent: "" }): Promise<void> {
  assertCan(actor, "marketing.approve", { tenantId: actor.tenantId });
  const tenantId = actor.tenantId!;
  const e = (await R.get(q, tenantId, experimentId, true)) ?? refuse(NOT_FOUND);
  if (e.status !== "complete" || !e.result) refuse("This experiment hasn’t finished yet, so there’s no buyer profile to send.");
  const p = e.result!.buyerProfile as ResearchResult["buyerProfile"] | null;
  if (!p || !p.jobTitles?.length) refuse(NO_BUYERS);
  const sent = (await q.query<{ at: Date | null }>("select sent_to_sales_at at from research.experiments where tenant_id = $1 and id = $2", [tenantId, e.id])).rows[0]?.at;
  if (sent) refuse("This buyer profile has already been sent to sales.");
  await assertWritable(q, tenantId, actor.role === "owner" ? "owner" : "team");
  await q.query("update research.experiments set sent_to_sales_at = now(), sent_to_sales_by = $3 where tenant_id = $1 and id = $2", [tenantId, e.id, actor.userId]);
  const r = e.result!;
  await publish(q, { type: "research.buyer_profile.approved", payload: {
    experimentId: e.id, modelType: e.modelType,
    profile: { industries: p!.industries, companySize: p!.companySize, locations: p!.locations, jobTitles: p!.jobTitles, signals: p!.signals.map((s) => ({ kind: s.kind, detail: s.detail })) },
    playbook: {
      objections: r.objections.slice(0, 8).map((o) => ({ label: o.label, detail: o.detail })),
      recommendations: r.recommendations.slice(0, 6).map((x) => ({ change: x.change, why: x.why })),
    },
  } });
  await audit(q, { action: "research.buyer_profile_sent", targetType: "research_experiment", targetId: e.id, ip: meta.ip, userAgent: meta.userAgent,
    metadata: { modelType: e.modelType, industries: p!.industries.length, titles: p!.jobTitles.length } });
}

/** Whether the "Send buyer profile to sales" button should show: finished, has buyers, not sent yet. */
export function hasBuyerProfile(actor: Actor, experimentId: string): Promise<Result<{ sendable: boolean; sent: boolean }>> {
  return tx(actor, async (c) => {
    const e = await mustGet(c, experimentId);
    const sent = !!(await c.q.query<{ at: Date | null }>("select sent_to_sales_at at from research.experiments where tenant_id = $1 and id = $2", [c.tenantId, e.id])).rows[0]?.at;
    const p = e.result?.buyerProfile as ResearchResult["buyerProfile"] | null | undefined;
    return ok({ sendable: e.status === "complete" && !!p?.jobTitles?.length && !sent, sent });
  });
}

/** What learning compares with reality. Read in the caller's transaction (RLS decides); null unless complete. */
export type Prediction = {
  experimentId: string; modelType: ModelType; predictionId: string | null;
  topObjections: { label: string; rank: number; share: number }[];
  bestSegments: string[];
  optionScores: { label: string; score: number }[];
};
export async function predictionFor(q: Queryable, experimentId: string): Promise<Prediction | null> {
  if (!R.isId(experimentId)) return null;
  const e = (await q.query<{ model_type: ModelType; result: ResearchResult }>(
    "select model_type, result from research.experiments where id = $1 and tenant_id = app.current_tenant() and status = 'complete'", [experimentId])).rows[0];
  if (!e) return null;
  const r = e.result;
  return {
    experimentId, modelType: e.model_type, predictionId: null,
    topObjections: r.objections.slice(0, 5).map((o) => ({ label: o.label, rank: o.rank, share: o.frequency })),
    bestSegments: r.segments.best.map((s) => s.segment),
    optionScores: r.scores.filter((s) => s.kind === "option").map((s) => ({ label: s.label, score: s.score })),
  };
}

/** The business view of a complete result, for another module in the caller's transaction (ad drafts). */
export async function resultForTenant(q: Queryable, experimentId: string): Promise<BusinessResult | null> {
  if (!R.isId(experimentId)) return null;
  const r = (await q.query<{ result: ResearchResult }>(
    "select result from research.experiments where id = $1 and tenant_id = app.current_tenant() and status = 'complete'", [experimentId])).rows[0];
  return r ? businessView(r.result) : null;
}

/** Platform only: which engine (and pinned commit) ran each experiment, for the console's accuracy per engine. */
export async function enginesForConsole(q: Queryable, experimentIds: string[]): Promise<Map<string, { engine: string; version: string }>> {
  const ids = experimentIds.filter(R.isId);
  if (!ids.length) return new Map();
  const rows = (await q.query<{ id: string; engine: string | null; version: string | null }>(
    "select id, engine_key engine, result->'runMetadata'->>'engineCommit' version from research.experiments where id = any($1::uuid[]) and app.is_platform()", [ids])).rows;
  return new Map(rows.map((r) => [r.id, { engine: r.engine ?? "unknown", version: r.version ?? "unknown" }]));
}

/** Super admin console only: which engine ran an experiment, with the full run metadata. */
export async function runDetailsForConsole(actor: Actor, experimentId: string) {
  assertCan(actor, "platform.console");
  const e = await withPlatform({ userId: actor.userId }, (q) => R.getAny(q, experimentId));
  if (!e) return null;
  return { id: e.id, tenantId: e.tenantId, modelType: e.modelType, engine: e.engineKey, status: e.status, percent: e.percent, startedAt: e.startedAt,
    finishedAt: e.finishedAt, runMetadata: e.result?.runMetadata ?? null };
}

// ---------- Background work ----------

const asPlatform = <T>(fn: (q: Queryable) => Promise<T>) => withPlatform({ userId: SYSTEM_USER_ID }, fn);
/** Engine errors are logged for the platform, cleaned of anything that looks like a key, an address or a long id. */
const clean = (e: unknown) => (e instanceof Error ? e.message : String(e)).replace(/[A-Za-z0-9_-]{24,}/g, "[redacted]").replace(/[^\s@]+@[^\s@]+/g, "[email]").slice(0, 300);
const log = (msg: string, f: Record<string, unknown>) => console.error(JSON.stringify({ level: "error", msg, ...f }));

/** A handler that wants another turn says after how long (the poll job checks again). */
type Again = { againMs: number } | void;

async function failRun(tenantId: string, id: string, error: string) {
  const failed = await withSystem(tenantId, async (q) => {
    const e = await R.get(q, tenantId, id, true);
    if (!e || isFinal(e.status)) return null;
    await R.finish(q, tenantId, id, { status: "failed", error });
    await publish(q, { type: "research.experiment_failed", payload: { experimentId: id } });
    return e;
  });
  if (failed) await alertFailure(failed.engineKey ?? engineKeyFor(failed.modelType), failed.modelType, error);
}

/**
 * Failed runs alert the super admin: one open alert per engine per hour, however many runs fail in it. No brief,
 * audience or business name in it, only the engine, the model and the reason we showed the business.
 */
async function alertFailure(engineKey: string, modelType: ModelType, reason: string) {
  const hour = new Date().toISOString().slice(0, 13);
  try {
    await asPlatform((q) => raiseAlert(q, { kind: "research_failure", severity: "medium", ref: `research:${engineKey}:${hour}`,
      summary: `Research runs are failing on the ${engineKey} engine (${MODEL_LABELS[modelType].name}): ${reason}`, label: "Research engines" }));
  } catch (err) { log("research failure alert couldn't be raised", { engine: engineKey, error: clean(err) }); }
}

async function start(e: R.Experiment): Promise<Again> {
  if (e.status !== "queued") return; // cancelled before it started: nothing to do
  const engine = e.engineKey ? engineByKey(e.engineKey) : engineFor(e.modelType);
  let ref = e.engineRef;
  if (!ref) {
    ref = await engine.createExperiment(e.tenantId, e.modelType, e.brief, e.audience, e.inputs);
    if (!(await withSystem(e.tenantId, (q) => R.saveEngineRef(q, e.tenantId, e.id, engine.key, ref!)))) return;
  }
  await engine.run({ tenantId: e.tenantId, experimentId: ref });
  const begun = await withSystem(e.tenantId, async (q) => {
    if (!(await R.markStarted(q, e.tenantId, e.id, "building_personas", 0))) return false;
    await R.enqueue(q, e.tenantId, { experimentId: e.id, operation: "poll", afterMs: timing.pollMs, maxAttempts: MAX_ATTEMPTS });
    return true;
  });
  // Cancelled while the engine was starting: tell the engine to stop.
  if (!begun) await withSystem(e.tenantId, (q) => R.enqueue(q, e.tenantId, { experimentId: e.id, operation: "cancel", maxAttempts: 3 }));
}

async function poll(e: R.Experiment): Promise<Again> {
  if (isFinal(e.status) || !e.engineKey || !e.engineRef) return;
  const engine = engineByKey(e.engineKey);
  const ref: EngineRef = { tenantId: e.tenantId, experimentId: e.engineRef };
  if (e.startedAt && Date.now() - e.startedAt.getTime() > MAX_RUN_MS) {
    await engine.cancel(ref).catch((err) => log("research engine cancel failed", { experimentId: e.id, error: clean(err) }));
    return failRun(e.tenantId, e.id, TOO_LONG);
  }
  let s;
  try { s = await engine.getStatus(ref); }
  catch (err) {
    if (err instanceof EngineNotFound) { log("research engine lost the run", { experimentId: e.id, engine: engine.key }); return failRun(e.tenantId, e.id, FAILED); }
    throw err;
  }
  if (s.status === "failed") {
    log("research engine reported a failed run", { experimentId: e.id, engine: engine.key, error: clean(s.error) });
    return failRun(e.tenantId, e.id, FAILED);
  }
  if (s.status === "complete") {
    const v = validateResult(await engine.getResults(ref));
    if (!v.ok) { log("research engine returned an invalid result", { experimentId: e.id, engine: engine.key, issues: v.issues.map(clean) }); return failRun(e.tenantId, e.id, INCOMPLETE); }
    // The result must say which model and engine produced it; anything else means it isn't this run's.
    if (v.result.runMetadata.modelType !== e.modelType) { log("research engine returned another model's result", { experimentId: e.id, engine: engine.key }); return failRun(e.tenantId, e.id, INCOMPLETE); }
    await withSystem(e.tenantId, async (q) => {
      const cur = await R.get(q, e.tenantId, e.id, true);
      if (!cur || isFinal(cur.status)) return;
      await R.finish(q, e.tenantId, e.id, { status: "complete", result: v.result });
      await publish(q, { type: "research.experiment_completed", payload: { experimentId: e.id, modelType: e.modelType, confidence: v.result.confidence.level } });
    });
    return;
  }
  const again = await withSystem(e.tenantId, async (q) => {
    const cur = await R.get(q, e.tenantId, e.id, true);
    if (!cur || isFinal(cur.status)) return false;
    // Never backwards: an out-of-order report can't move the stage or the percent down.
    const status = s.status !== "queued" && statusOrder(s.status) > statusOrder(cur.status) ? s.status : cur.status;
    const percent = Math.max(cur.percent, Math.min(99, Math.max(0, Math.round(s.percent))));
    if (status !== cur.status || percent !== cur.percent) await R.progress(q, e.tenantId, e.id, status, percent);
    return true;
  });
  if (again) return { againMs: timing.pollMs };
}

async function stop(e: R.Experiment): Promise<Again> {
  if (!e.engineKey || !e.engineRef) return;
  await engineByKey(e.engineKey).cancel({ tenantId: e.tenantId, experimentId: e.engineRef });
}

const HANDLERS: Record<R.Operation, (e: R.Experiment) => Promise<Again>> = { start, poll, cancel: stop };

/**
 * Scheduled: takes due research jobs one at a time. Each runs inside its experiment's own business; engines are called
 * outside any transaction. A job that throws is retried with back-off; when its tries are used up the run is failed.
 */
export async function runResearchJobs(max = 10): Promise<{ done: number; failed: number }> {
  let done = 0, failed = 0;
  for (let i = 0; i < max; i++) {
    const job = await asPlatform((q) => R.claim(q));
    if (!job) break;
    try {
      const e = await withSystem(job.tenantId, (q) => R.get(q, job.tenantId, job.experimentId));
      const next = e ? await HANDLERS[job.operation](e) : undefined;
      await asPlatform((q) => (next ? R.jobAgain(q, job.id, next.againMs) : R.jobDone(q, job.id)));
      done++;
    } catch (err) {
      failed++;
      const msg = clean(err);
      log("research job failed", { jobId: job.id, operation: job.operation, attempt: job.attempts, error: msg });
      const final = await asPlatform((q) => R.jobFailed(q, job.id, msg, timing.retryMs));
      if (final && job.operation !== "cancel") await failRun(job.tenantId, job.experimentId, FAILED);
    }
  }
  return { done, failed };
}

// A member's buyer profile reaches sales once a marketing lead (or the owner) approves it in the approvals inbox.
// Runs inside the decision's transaction, as the person who decided.
onApproved("buyer_profile", async (q, a, decider) => {
  if (a.experimentId) await sendBuyerProfileIn(q, decider, a.experimentId);
});
