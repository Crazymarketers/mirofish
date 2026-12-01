import type { ReactNode } from "react";
import { ConsoleShell } from "@/components/ui/ConsoleShell";
import { requireActor } from "@/shared/security/request-context";
import { getSession } from "@/modules/identity/sessions";
import { sessionToken } from "@/shared/security/request-context";
import { withPlatform } from "@/shared/db/tenant";
import { businesses, currentIncident, openAlertCount } from "@/modules/admin/console";
import { initials } from "@/shared/format";

export default async function ConsoleLayout({ children }: { children: ReactNode }) {
  const actor = await requireActor("platform.console");
  const me = await getSession(await sessionToken());
  const data = await withPlatform({ userId: actor.userId }, async (q) => {
    // One transaction, one connection: queries run one after another.
    const alerts = await openAlertCount(q);
    const inc = await currentIncident(q);
    const list = await businesses(q);
    const partners = await q.query<{ key: string; display_name: string }>("select key, display_name from integrations.providers order by sort");
    return { alerts, inc, list, partners: partners.rows };
  });
  const healthy = !data.inc || data.inc.status === "resolved";
  return (
    <ConsoleShell
      user={{ name: me?.name ?? "Staff", initials: initials(me?.name ?? "S") }}
      openAlerts={data.alerts}
      health={{ ok: healthy, label: healthy ? "All systems normal" : `1 incident: ${data.inc!.status}` }}
      search={[
        ...data.list.map((b) => ({ label: b.name, type: "Business" as const, href: `/console/businesses/${b.id}` })),
        ...data.partners.map((p) => ({ label: p.display_name, type: "Partner" as const, href: `/console/integrations/${encodeURIComponent(p.key)}` })),
      ]}
    >
      {children}
    </ConsoleShell>
  );
}
