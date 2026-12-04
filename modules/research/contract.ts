import type { Audience, ExperimentInputs, ModelType, Stage, ResearchResultInput } from "./types";
import type { CountryFigures } from "./figures";

/**
 * The one contract every research engine adapter implements, whether it is the mock below or, later, an HTTP client for
 * one of the engine services (POST /runs, GET /runs/{id}; see the research engines plan). The research module is the
 * only caller, and only from the background job (index.ts runResearchJobs): no engine is ever called while a person's
 * request is waiting.
 *
 * An engine run belongs to one business. Every call after createExperiment names the business again, and an engine must
 * answer "not found" (EngineNotFound) when the business doesn't match, as the engine services do with their tenant header.
 */
export interface ResearchEngine {
  /** Internal engine id (mock, tinytroupe, concordia, mirofish, agentsociety). Never shown to a business. */
  readonly key: string;
  readonly modelTypes: readonly ModelType[];
  /** Sets the experiment up on the engine and returns the engine's own id for it. Nothing runs yet. */
  createExperiment(tenantId: string, modelType: ModelType, brief: string, audience: Audience, inputs: ExperimentInputs, ctx?: EngineContext): Promise<string>;
  /** Starts the run. Returns as soon as the engine has accepted it; the work happens on the engine. */
  run(ref: EngineRef): Promise<void>;
  getStatus(ref: EngineRef): Promise<EngineStatus>;
  /** Only once getStatus says complete. The answer is checked against ResearchResultSchema before it is stored. */
  getResults(ref: EngineRef): Promise<ResearchResultInput>;
  /** Stops the run. Safe to call more than once, or after the run has finished. */
  cancel(ref: EngineRef): Promise<void>;
}

/** An engine's experiment id, always with the business it belongs to. */
export type EngineRef = { tenantId: string; experimentId: string };
export type EngineStatus =
  | { status: "queued" | Stage; percent: number }
  | { status: "complete"; percent: 100 }
  | { status: "failed"; percent: number; error: string };

/** What the background job adds for a run: public figures for Market, and the token cap from the cost estimate. */
export type EngineContext = {
  figures?: CountryFigures[];
  /** Market: the price in US dollars a year, and per country the yearly price as a share of GDP per person (null: unknown). */
  yearlyUsd?: number | null;
  affordability?: Record<string, number | null>;
  maxTokens?: number;
};

/** The engine has no such experiment for this business. */
export class EngineNotFound extends Error { constructor() { super("No such experiment on this engine"); } }

/** The engine service is reachable but not set up for this model (for example, no approved memory-graph service). Not retried. */
export class EngineNotConfigured extends Error { constructor() { super("This research engine isn't set up"); } }

/** now: a clock for tests. baseUrl, token and fetch: how an HTTP adapter reaches its engine service (defaults from env). */
export type EngineOptions = {
  now?: () => number;
  baseUrl?: string;
  token?: string;
  fetch?: (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
};
export type EngineFactory = (o?: EngineOptions) => ResearchEngine;
