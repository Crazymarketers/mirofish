import { describe, it, expect } from "vitest";
import { IdeaTestInputsSchema } from "@/modules/research/models/idea-test/inputs";
import { estimateIdeaTest, IDEA_TEST_PROFILE, horizonSteps } from "@/modules/research/models/idea-test/estimate";

const inputs = (o: Record<string, unknown> = {}) => IdeaTestInputsSchema.parse({
  problem: "Clinics lose bookings when nobody answers the phone.", market: "b2b",
  pricing: { proposedPrice: 99, model: "subscription_monthly" }, alternatives: [{ name: "Answering service", kind: "competitor" }], ...o,
});

describe("Idea test cost estimate", () => {
  it("is a whole number of tokens and LLM calls, for B2B and B2C", () => {
    for (const market of ["b2b", "b2c"]) {
      const e = estimateIdeaTest(inputs({ market }));
      expect(Number.isInteger(e.tokens) && e.tokens > 0).toBe(true);
      expect(Number.isInteger(e.llmCalls) && e.llmCalls > 0).toBe(true);
      expect(e.tokens % 1000).toBe(0);
    }
  });

  it("grows with personas, price points, features and the horizon", () => {
    const base = estimateIdeaTest(inputs());
    expect(estimateIdeaTest(inputs({ personaCount: 48 })).tokens).toBeGreaterThan(base.tokens);
    expect(estimateIdeaTest(inputs({ pricing: { proposedPrice: 99, model: "subscription_monthly", pricePoints: [49, 79, 99, 129, 159, 199] } })).tokens).toBeGreaterThan(base.tokens);
    expect(estimateIdeaTest(inputs({ features: ["Calendar booking", "Text replies"] })).tokens).toBeGreaterThan(base.tokens);
    expect(estimateIdeaTest(inputs({ horizonMonths: 3 })).tokens).toBeLessThan(base.tokens);
  });

  it("uses the approved focus group's size when the run plan gives one", () => {
    expect(estimateIdeaTest(inputs(), { personaCount: 48 }).tokens).toBe(estimateIdeaTest(inputs({ personaCount: 48 })).tokens);
  });

  it("walks retention through months 1, 3, 6 and 12 up to the horizon", () => {
    expect(horizonSteps(3)).toEqual([1, 3]);
    expect(horizonSteps(6)).toEqual([1, 3, 6]);
    expect(horizonSteps(12)).toEqual([1, 3, 6, 12]);
  });

  it("declares the panel limits: 10 to 60, in threes for B2B", () => {
    expect(IDEA_TEST_PROFILE.panel.min).toBe(10);
    expect(IDEA_TEST_PROFILE.panel.max).toBe(60);
    expect(IDEA_TEST_PROFILE.panel.step(inputs())).toBe(3);
    expect(IDEA_TEST_PROFILE.panel.step(inputs({ market: "b2c" }))).toBe(1);
    expect(IDEA_TEST_PROFILE.estimate).toBe(estimateIdeaTest);
  });
});
