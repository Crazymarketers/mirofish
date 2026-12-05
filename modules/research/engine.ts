import type { ModelType } from "./types";
import type { EngineFactory, ResearchEngine } from "./contract";
import { mockEngine } from "./adapters/mock";
import { tinytroupeEngine } from "./adapters/tinytroupe";
import { concordiaEngine, concordiaConfigured } from "./adapters/concordia";

/** Picks the engine adapter for each research model. Server-side only: which engine ran is never shown to a business. */

/**
 * Every adapter, by key. tests/research/engine-contract.test.ts runs each of these through a full experiment for every
 * model it supports and checks the result is a valid ResearchResult, so a new adapter is covered the moment it is added.
 */
export const ENGINE_FACTORIES: Record<string, EngineFactory> = {
  mock: (o) => mockEngine(o),
  concordia: (o) => concordiaEngine(o),
  tinytroupe: (o) => tinytroupeEngine(o),
};

/** The TinyTroupe service is configured: its URL and the shared service token (32+ characters). */
export function tinytroupeConfigured(env: Record<string, string | undefined> = process.env): boolean {
  return !!env.RESEARCH_TINYTROUPE_URL && !!env.ENGINE_SERVICE_TOKEN && env.ENGINE_SERVICE_TOKEN.length >= 32;
}

/**
 * Which engine runs each research model. A model moves to its engine only once that engine's service is configured
 * (URL and token in the environment); until then it stays on the demo engine. Read at call time, so config changes
 * need no code change.
 */
export function routeFor(modelType: ModelType, env: Record<string, string | undefined> = process.env): string {
  if (modelType === "idea_test" && concordiaConfigured(env)) return "concordia";
  if (modelType === "ad_test" && tinytroupeConfigured(env)) return "tinytroupe";
  return "mock";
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
