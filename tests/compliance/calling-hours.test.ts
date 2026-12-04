import { describe, it, expect } from "vitest";
import { ALL_US, callingWindow, zonesFor, zoneLabel } from "@/shared/compliance/calling-hours";

/** Rulebook 3: calls only 8am to 9pm in the recipient's local time, worked out from the area code. */
describe("calling hours", () => {
  it("knows the time zone of an area code", () => {
    expect(zonesFor("+12125550100")).toEqual(["America/New_York"]);
    expect(zonesFor("+15125550100")).toEqual(["America/Chicago"]);
    expect(zonesFor("+13035550100")).toEqual(["America/Denver"]);
    expect(zonesFor("+16025550100")).toEqual(["America/Phoenix"]);
    expect(zonesFor("+14155550100")).toEqual(["America/Los_Angeles"]);
    expect(zonesFor("+19075550100")).toEqual(["America/Anchorage"]);
    expect(zonesFor("+18085550100")).toEqual(["Pacific/Honolulu"]);
  });

  it("treats split area codes as both zones, and unknown or foreign numbers as every US zone", () => {
    expect(zonesFor("+18505550100")).toEqual(["America/New_York", "America/Chicago"]);
    expect(zonesFor("+12045550100")).toEqual(ALL_US); // Manitoba: not mapped
    expect(zonesFor("+442071234567")).toEqual(ALL_US);
    expect(zoneLabel(ALL_US)).toBe("every US time zone");
  });

  it("allows 8am to 9pm local and refuses outside it, with the next allowed time", () => {
    // 2026-12-04 14:00 UTC = 8:00 Central, 7:00 Mountain
    const at = new Date("2026-12-04T14:00:00Z");
    expect(callingWindow("+15125550100", at).allowed).toBe(true);
    const denver = callingWindow("+13035550100", at);
    expect(denver.allowed).toBe(false);
    expect(denver.nextAllowedAt?.toISOString()).toBe("2026-12-04T15:00:00.000Z");
    // 2026-12-05 03:00 UTC = 21:00 Central: closed
    expect(callingWindow("+15125550100", new Date("2026-12-05T03:00:00Z")).allowed).toBe(false);
    expect(callingWindow("+15125550100", new Date("2026-12-05T02:59:00Z")).allowed).toBe(true);
  });

  it("a split code must fit the window on both sides of the line", () => {
    // 13:30 UTC = 8:30 Eastern but 7:30 Central
    expect(callingWindow("+12125550100", new Date("2026-12-04T13:30:00Z")).allowed).toBe(true);
    expect(callingWindow("+18505550100", new Date("2026-12-04T13:30:00Z")).allowed).toBe(false);
  });
});
