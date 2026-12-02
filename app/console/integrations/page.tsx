import type { Metadata } from "next";
import { requireActor } from "@/shared/security/request-context";
import { withPlatform } from "@/shared/db/tenant";
import { deliveries, partners } from "@/modules/admin/console";
import { when } from "@/shared/format";
import { IntegrationsView, type IntegrationsProps } from "./IntegrationsView";

export const metadata: Metadata = { title: "Integrations" };

/** Design: flow-sa-10-platintegrations */
export default async function Integrations() {
  const actor = await requireActor("integrations.manage");
  const props = await withPlatform({ userId: actor.userId }, async (q): Promise<IntegrationsProps> => {
    const pts = await partners(q);
    const hooks = await deliveries(q);
    return {
      partners: pts.map((p) => ({ key: p.key, name: p.name, usedFor: p.usedFor, status: p.status, balance: p.health.balance.label, sync: p.paused ? "Paused" : p.health.lastSync,
        errors: p.health.errors24h, cost: p.cost, mask: p.revoked ? "Revoked" : p.mask })),
      hooks: hooks.map((h) => ({ id: h.id, title: `${h.event} to ${h.target}`, line: `${h.error} · ${when(h.at)}`, delivered: h.delivered })),
    };
  });
  return <IntegrationsView {...props} />;
}
