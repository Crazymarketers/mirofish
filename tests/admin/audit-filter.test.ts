import { describe, it, expect } from "vitest";
import { matchAudit, badRange, type AuditFilter } from "@/modules/admin/audit-filter";

const now = new Date("2026-12-02T12:00:00");
const row = { at: new Date("2026-12-02T09:00:00"), who: "Nia Adeyemi", kind: "Staff" as const, action: "Credits added", business: "Harbor Logistics", tenantId: "t1", reason: "Goodwill", ip: "1.2.3.4" };
const m = (f: AuditFilter, r = row) => matchAudit(r, f, now);

describe("audit filter", () => {
  it("matches everything with no filters", () => expect(m({})).toBe(true));
  it("searches who, what, why, business and address, ignoring case", () => {
    for (const q of ["nia", "CREDITS", "goodwill", "harbor", "1.2.3"]) expect(m({ q })).toBe(true);
    expect(m({ q: "zzz" })).toBe(false);
  });
  it("filters by kind and business", () => {
    expect(m({ kind: "Business" })).toBe(false);
    expect(m({ kind: "Staff", tenantId: "t1" })).toBe(true);
    expect(m({ tenantId: "t2" })).toBe(false);
  });
  it("filters by period", () => {
    expect(m({ period: "Today" })).toBe(true);
    expect(m({ period: "Today" }, { ...row, at: new Date("2026-12-01T23:00:00") })).toBe(false);
    expect(m({ period: "Last 7 days" }, { ...row, at: new Date("2026-11-26T10:00:00") })).toBe(true);
    expect(m({ period: "Last 7 days" }, { ...row, at: new Date("2026-11-20T10:00:00") })).toBe(false);
    expect(m({ period: "Custom", from: "2026-12-01", to: "2026-12-02" })).toBe(true);
    expect(m({ period: "Custom", from: "2026-11-01", to: "2026-11-30" })).toBe(false);
  });
  it("flags a custom range whose start is after its end, and matches nothing then", () => {
    const f: AuditFilter = { period: "Custom", from: "2026-12-03", to: "2026-12-01" };
    expect(badRange(f)).toBe(true);
    expect(m(f)).toBe(false);
    expect(badRange({ period: "Today", from: "2026-12-03", to: "2026-12-01" })).toBe(false);
  });
});
