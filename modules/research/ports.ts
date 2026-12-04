import "server-only";
import type { Actor } from "@/modules/identity/permissions";
import type { Queryable } from "@/shared/db/client";
import type { Inputs } from "./types";
import { DEFAULT_MAX_ROUNDS } from "./outcome-target";

/**
 * STAND-INS for work other threads own. Each is a small function with the shape the real one is expected to have, so
 * swapping it is a one-line change here and nothing else in this module moves.
 *
 * - Credits (estimate, hold, charge, refund) and plan limits: the shared research layer.
 * - The budget gate for extra paid rounds: the Marketing department (marketing.checkRunBudget).
 *
 * Until they land nothing is charged: the estimates are shown and must be accepted, but no credits move.
 */

/** Credits for one run: one per persona per round, at least 5. Replaced by the shared research layer's estimate. */
export function estimateRunCredits(inputs: Pick<Inputs, "personaCount" | "rounds">): number {
  return Math.max(5, inputs.personaCount * inputs.rounds);
}

/** Credits for one persona-chat question: one per persona asked. */
export function estimateChatCredits(personas: number): number {
  return Math.max(1, personas);
}

/** Desired-outcome rounds the business's plan allows. Replaced by the plan setting from the shared research layer. */
export async function planRoundLimit(q: Queryable, tenantId: string): Promise<number> {
  void q; void tenantId;
  return DEFAULT_MAX_ROUNDS;
}

/** The Marketing department's budget gate. Stand-in: always within budget. */
export async function checkRunBudget(q: Queryable, actor: Actor, credits: number): Promise<"ok" | "needs_approval"> {
  void q; void actor; void credits;
  return "ok";
}

/** Our engines' internal names, so text from an engine can never show one to a business. */
const ENGINE_NAMES = /\b(tiny\s*troupe|concordia|miro\s*fish|agent\s*society2?|agentsociety2?|mock engine|test engine)\b/gi;
export const scrubEngineNames = (s: string) => s.replace(ENGINE_NAMES, "the simulation");
