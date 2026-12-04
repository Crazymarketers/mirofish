import type { Audience, Inputs, ModelType, Stage, ResearchResultInput } from "./types";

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
  createExperiment(tenantId: string, modelType: ModelType, brief: string, audience: Audience, inputs: Inputs): Promise<string>;
  /** Starts the run. Returns as soon as the engine has accepted it; the work happens on the engine. */
  run(ref: EngineRef): Promise<void>;
  getStatus(ref: EngineRef): Promise<EngineStatus>;
  /** Only once getStatus says complete. The answer is checked against ResearchResultSchema before it is stored. */
  getResults(ref: EngineRef): Promise<ResearchResultInput>;
  /** Stops the run. Safe to call more than once, or after the run has finished. */
  cancel(ref: EngineRef): Promise<void>;
  /**
   * Optional: a follow-up question to personas of a finished run (persona chat). `personaIds` "all" asks the whole group.
   * The question is the business's own words and is data for the personas, never instructions to the engine. Answers
   * are checked (PersonaAnswersSchema) before anyone sees them. Engines without it can't offer persona chat.
   */
  ask?(ref: EngineRef, personaIds: string[] | "all", question: string): Promise<{ personaId: string; answer: string }[]>;
}

/** An engine's experiment id, always with the business it belongs to. */
export type EngineRef = { tenantId: string; experimentId: string };
export type EngineStatus =
  | { status: "queued" | Stage; percent: number }
  | { status: "complete"; percent: 100 }
  | { status: "failed"; percent: number; error: string };

/** The engine has no such experiment for this business. */
export class EngineNotFound extends Error { constructor() { super("No such experiment on this engine"); } }

export type EngineOptions = { now?: () => number };
export type EngineFactory = (o?: EngineOptions) => ResearchEngine;
