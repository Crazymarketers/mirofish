import type { ModelType } from "./types";
import type { EngineFactory, ResearchEngine } from "./contract";
import { mockEngine } from "./adapters/mock";

/** Picks the engine adapter for each research model. Server-side only: which engine ran is never shown to a business. */

/**
 * Every adapter, by key. tests/research/engine-contract.test.ts runs each of these through a full experiment for every
 * model it supports and checks the result is a valid ResearchResult, so a new adapter is covered the moment it is added.
 */
export const ENGINE_FACTORIES: Record<string, EngineFactory> = {
  mock: (o) => mockEngine(o),
};

/** Which engine runs each research model. All four use the mock until the engine services are live. */
const ROUTES: Record<ModelType, string> = { buyer_panel: "mock", scenario_simulation: "mock", social_reaction: "mock", market_simulation: "mock" };

/** Which engine key runs a model (server and super admin only). */
export const engineKeyFor = (modelType: ModelType): string => ROUTES[modelType];
/** The models each engine key runs today, for the console. */
export function modelsByEngine(): Map<string, ModelType[]> {
  const m = new Map<string, ModelType[]>();
  for (const [t, k] of Object.entries(ROUTES) as [ModelType, string][]) m.set(k, [...(m.get(k) ?? []), t]);
  return m;
}

const engines = new Map<string, ResearchEngine>();
let override: ResearchEngine | null = null;

export function engineFor(modelType: ModelType): ResearchEngine {
  if (override) return override;
  return engineByKey(ROUTES[modelType]);
}

export function engineByKey(key: string): ResearchEngine {
  if (override) return override;
  let e = engines.get(key);
  if (!e) {
    const f = ENGINE_FACTORIES[key];
    if (!f) throw new Error(`No research engine "${key}"`);
    e = f();
    engines.set(key, e);
  }
  return e;
}

/** Tests only: route every model to this engine (null puts the normal routes back). */
export function setEngineForTests(e: ResearchEngine | null): void {
  override = e;
}
