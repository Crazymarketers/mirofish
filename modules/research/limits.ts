import type { Queryable } from "@/shared/db/client";
import { getTenant } from "@/modules/identity/directory";
import type { ModelType } from "./types";
import { engineKeyFor } from "./engine";

/**
 * Research limits per plan, set by the super admin. Experiments per month is enforced here (createExperiment); personas,
 * rounds and ads per Ad test are read by the shared research layer and the Ad test adapter through planLimitsFor().
 */
export type PlanLimits = { maxExperimentsMonth: number; maxPersonas: number; maxRounds: number; maxAdsPerTest: number };
/** For a plan with no row. Generous enough not to get in the way until the super admin sets real ones. */
export const DEFAULT_LIMITS: PlanLimits = { maxExperimentsMonth: 50, maxPersonas: 100, maxRounds: 3, maxAdsPerTest: 6 };

type Row = { plan_key: string; max_experiments_month: number; max_personas: number; max_rounds: number; max_ads_per_test: number };
const toLimits = (r: Row): PlanLimits => ({ maxExperimentsMonth: r.max_experiments_month, maxPersonas: r.max_personas, maxRounds: r.max_rounds, maxAdsPerTest: r.max_ads_per_test });

export async function limitsForPlan(q: Queryable, planKey: string | null): Promise<PlanLimits> {
  if (!planKey) return DEFAULT_LIMITS;
  const r = (await q.query<Row>("select * from research.plan_limits where plan_key = $1", [planKey])).rows[0];
  return r ? toLimits(r) : DEFAULT_LIMITS;
}

/** The limits for the business of the current transaction (row-level security decides which business). */
export async function planLimitsFor(q: Queryable, tenantId: string): Promise<PlanLimits> {
  return limitsForPlan(q, (await getTenant(q, tenantId))?.planKey ?? null);
}

export async function allPlanLimits(q: Queryable): Promise<Map<string, PlanLimits>> {
  return new Map((await q.query<Row>("select * from research.plan_limits")).rows.map((r) => [r.plan_key, toLimits(r)]));
}

/** Start of the calendar month (UTC), for experiments per month. */
export const monthStart = (d = new Date()) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));

export async function experimentsThisMonth(q: Queryable, tenantId: string): Promise<number> {
  return (await q.query<{ n: number }>("select count(*)::int n from research.experiments where tenant_id = $1 and created_at >= $2", [tenantId, monthStart()])).rows[0].n;
}

/** Whether the engine that runs this model is turned on. An engine with no registry row counts as on. */
export async function modelPaused(q: Queryable, modelType: ModelType): Promise<boolean> {
  const r = (await q.query<{ enabled: boolean }>("select enabled from research.engines where key = $1", [engineKeyFor(modelType)])).rows[0];
  return r ? !r.enabled : false;
}
