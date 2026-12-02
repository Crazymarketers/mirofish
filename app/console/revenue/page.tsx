import type { Metadata } from "next";
import { requireActor } from "@/shared/security/request-context";
import { withPlatform } from "@/shared/db/tenant";
import { businesses, costByProvider, monthRange, priceBook, totals } from "@/modules/admin/console";
import { monthLong } from "@/shared/format";
import { RevenueView, type Period } from "./RevenueView";

export const metadata: Metadata = { title: "Revenue & margin" };

/** Design: flow-sa-03-revenue */
export default async function Revenue() {
  const actor = await requireActor("platform.console");
  const periods = await withPlatform({ userId: actor.userId }, async (q) => {
    const pb = await priceBook(q);
    const [m0a, m0b] = monthRange(0), [m1a, m1b] = monthRange(1), [qa] = monthRange(3), [, qb] = monthRange(1);
    const ranges: [string, Date, Date][] = [[monthLong(m0a), m0a, m0b], [monthLong(m1a), m1a, m1b], ["Last 3 months", qa, qb]];
    const out: Period[] = [];
    for (const [label, from, to] of ranges) {
      const list = await businesses(q, { from, to });
      const t = totals(list, pb.unit);
      const prov = await costByProvider(q, from, to);
      out.push({
        label, unit: pb.unit, totals: t, paying: list.filter((b) => b.revenue).length,
        rows: list.map((b) => ({ id: b.id, name: b.name, plan: b.plan, fee: b.used ? b.fee : 0, used: b.used, revenue: b.revenue, cost: b.cost, kept: b.kept, margin: b.margin })),
        providers: prov.map((p) => ({ name: p.name, cost: p.cost })),
        pillars: ["Sales data", "Voice", "AI"].map((pl) => ({ pillar: pl, cost: prov.filter((p) => p.pillar === pl).reduce((a, p) => a + p.cost, 0) })),
      });
    }
    return out;
  });
  return <RevenueView periods={periods} />;
}
