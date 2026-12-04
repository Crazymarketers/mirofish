import type { ModelType } from "./types";
import type { EngineFactory, ResearchEngine } from "./contract";
import { mockEngine } from "./adapters/mock";
import { tinytroupeEngine } from "./adapters/tinytroupe";

/** Picks the engine adapter for each research model. Server-side only: which engine ran is never shown to a business. */

/**
 * Every adapter, by key. tests/research/engine-contract.test.ts runs each of these through a full experiment for every
 * model it supports and checks the result is a valid ResearchResult, so a new adapter is covered the moment it is added.
 */
export const ENGINE_FACTORIES: Record<string, EngineFactory> = {
  mock: (o) => mockEngine(o),
  tinytroupe: (o) => tinytroupeEngine(o),
};

/** Which engine runs each research model. The panel models use the mock until their engine services are live. */
const ROUTES: Record<ModelType, string> = { buyer_panel: "mock", scenario_simulation: "mock", social_reaction: "mock", market_simulation: "mock", ad_test: "tinytroupe" };

/** An engine whose service isn't configured yet falls back to the mock (demo data, clearly labelled as such). */
const configured: Record<string, () => boolean> = {
  tinytroupe: () => !!process.env.RESEARCH_TINYTROUPE_URL && !!process.env.ENGINE_SERVICE_TOKEN,
};
export function routeFor(modelType: ModelType): string {
  const key = ROUTES[modelType];
  return configured[key] && !configured[key]() ? "mock" : key;
}

const engines = new Map<string, ResearchEngine>();
let override: ResearchEngine | null = null;

export function engineFor(modelType: ModelType): ResearchEngine {
  if (override) return override;
  return engineByKey(routeFor(modelType));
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
