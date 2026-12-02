import { describe, it, expect } from "vitest";
import { costPerLead, marginPerLead, DEFAULT_ROUTE, isValidChoice, savings, withDefaults } from "@/modules/integrations/routing";

describe("routing", () => {
  it("prices the default route as the design does", () => {
    // (0.02 + 0.09 + 0.004 + 0.02) / 0.86
    expect(costPerLead(DEFAULT_ROUTE)).toBeCloseTo(0.1558, 3);
    expect(marginPerLead(DEFAULT_ROUTE)).toBe(61);
  });
  it("only accepts options from the allowed list", () => {
    expect(isValidChoice("con", "Apollo → Lusha")).toBe(true);
    expect(isValidChoice("con", "Evil provider")).toBe(false);
    expect(isValidChoice("__proto__", "x")).toBe(false);
  });
  it("suggests cheaper swaps", () => {
    const s = savings(withDefaults({ con: "Lusha → Apollo", ver: "ZeroBounce", ai: "Claude" }));
    expect(s.map((x) => x.title)).toEqual(["try Apollo before Lusha", "verify with treg", "use OpenAI for drafts"]);
    expect(s.every((x) => x.savesCents > 0)).toBe(true);
  });
});
