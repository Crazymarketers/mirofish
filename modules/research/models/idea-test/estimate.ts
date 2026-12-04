import { PANEL, type IdeaTestInputs } from "./inputs";

/**
 * A ceiling on what an Idea test run costs in LLM calls and tokens, worked out before the run from its inputs alone.
 * The shared research layer prices it in credits, adds evidence and persona costs, and caps the engine at these tokens,
 * so a business never pays more than the estimate it accepted. Pure: same inputs, same answer.
 *
 * The per-call token figures are first guesses, to be calibrated on the first local-model run.
 */

const TOKENS = { backstory: 1500, question: 900, meetingTurn: 1800, challengeTurn: 1500, retentionStep: 1000, synthesis: 8000 } as const;
const MARGIN = 1.3;
/** Share of personas assumed to say yes, for the stages only buyers go through. A ceiling, so on the high side. */
const BUYER_SHARE = 0.7;
const B2C_GROUP = 5;

/** Retention is checked at months 1, 3, 6 and 12, up to the horizon. */
export const horizonSteps = (h: 3 | 6 | 12): number[] => [1, 3, 6, 12].filter((m) => m <= h);

/** Fixed questions each persona answers on its own: demand (3), the four price questions, one per price point, pricing model,
 * switching (3), adoption (2), plus feature ranking when features are given. */
export const questionCount = (i: IdeaTestInputs) => 3 + 4 + i.pricing.pricePoints.length + 1 + 3 + 2 + (i.features.length ? 1 : 0);

export function estimateIdeaTest(i: IdeaTestInputs, plan: { personaCount?: number } = {}): { llmCalls: number; tokens: number } {
  const p = plan.personaCount ?? i.personaCount;
  const buyers = Math.ceil(p * BUYER_SHARE);
  // B2B: one meeting per account of three, 3 rounds of 3 speakers plus each role's decision. B2C: groups of 5, 2 rounds plus final stances.
  const meetingTurns = i.market === "b2b" ? (p / 3) * (3 * 3 + 3) : Math.ceil(p / B2C_GROUP) * (B2C_GROUP * 2 + B2C_GROUP);
  const parts = {
    backstory: p,
    question: p * questionCount(i),
    meetingTurn: Math.ceil(meetingTurns),
    challengeTurn: buyers * 4, // the sceptic's challenge, the reply, the follow-up, the final answer
    retentionStep: buyers * horizonSteps(i.horizonMonths).length,
    synthesis: 1,
  };
  const llmCalls = Object.values(parts).reduce((a, b) => a + b, 0);
  const raw = (Object.keys(parts) as (keyof typeof parts)[]).reduce((t, k) => t + parts[k] * TOKENS[k], 0);
  return { llmCalls, tokens: Math.ceil((raw * MARGIN) / 1000) * 1000 };
}

/** What the shared research layer needs to know about this model: its estimate and its panel limits. */
export const IDEA_TEST_PROFILE = {
  estimate: estimateIdeaTest,
  panel: { min: PANEL.min, max: PANEL.max, step: (i: IdeaTestInputs) => (i.market === "b2b" ? PANEL.b2bGroup : 1) },
  maxRounds: 3,
} as const;
