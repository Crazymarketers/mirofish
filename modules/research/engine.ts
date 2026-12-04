import type { ModelType } from "./types";
import type { EngineFactory, ResearchEngine } from "./contract";
import { mockEngine } from "./adapters/mock";
import { mirofishEngine } from "./adapters/mirofish";
import { agentsocietyEngine } from "./adapters/agentsociety";

/** Picks the engine adapter for each research model. Server-side only: which engine ran is never shown to a business. */

/**
 * Every adapter, by key. tests/research/engine-contract.test.ts runs each of these through a full experiment for every
 * model it supports and checks the result is a valid ResearchResult, so a new adapter is covered the moment it is added.
 */
export const ENGINE_FACTORIES: Record<string, EngineFactory> = {
  mock: (o) => mockEngine(o),
  mirofish: (o) => mirofishEngine(o),
  agentsociety: (o) => agentsocietyEngine(o),
};

/** Which engine runs each research model. All four use the mock until the engine services are live. */
const ROUTES: Record<ModelType, string> = { buyer_panel: "mock", scenario_simulation: "mock", reaction: "mock", market: "mock" };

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
