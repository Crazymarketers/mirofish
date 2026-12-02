import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

/**
 * Next.js renders a layout and its page at the same time, so a page can't rely on its layout's guard:
 * when the layout shows the "not for your role" state, the page still runs. Every page that asks
 * salesPage() or ownerPage() for the actor must handle "no" itself instead of asserting it away with `!`.
 */
const APP = join(__dirname, "../../app");

function pages(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => { const p = join(dir, f); return statSync(p).isDirectory() ? pages(p) : f === "page.tsx" ? [p] : []; });
}

describe("page guards", () => {
  it("no page assumes the layout already refused people without the permission", () => {
    const bad = pages(APP).filter((f) => /(?:salesPage|ownerPage)\([^)]*\)\)!/.test(readFileSync(f, "utf8"))).map((f) => relative(APP, f));
    expect(bad).toEqual([]);
  });
});
