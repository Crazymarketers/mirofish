import type { ModelType } from "./types";
import type { EngineFactory, ResearchEngine } from "./contract";
import { mockEngine } from "./adapters/mock";
import { mirofishEngine } from "./adapters/mirofish";
import { agentsocietyEngine } from "./adapters/agentsociety";
import { engineUrlOk } from "./adapters/http";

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

/** Which engine service runs each research model, once it is configured. Until then, the demo engine. */
const SERVICES: Partial<Record<ModelType, { key: string; urlEnv: string; liveEnv?: string }>> = {
  reaction: { key: "mirofish", urlEnv: "RESEARCH_MIROFISH_URL", liveEnv: "RESEARCH_REACTION_LIVE" },
  market: { key: "agentsociety", urlEnv: "RESEARCH_AGENTSOCIETY_URL" },
};

/**
 * The engine key a new run of this model goes to. A service is used only when its URL and the service token are set,
 * and, for Reaction, only once RESEARCH_REACTION_LIVE is exactly "true" (it stays off until the memory-graph service the
 * MiroFish engine uses has passed review). A run keeps the engine it started on: it never falls back to demo data.
 */
export function routeFor(modelType: ModelType): string {
  const s = SERVICES[modelType];
  if (!s) return "mock";
  const configured = engineUrlOk(process.env[s.urlEnv] ?? "") && (process.env.ENGINE_SERVICE_TOKEN ?? "").length >= 32;
  if (!configured || (s.liveEnv && process.env[s.liveEnv] !== "true")) return "mock";
  return s.key;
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
