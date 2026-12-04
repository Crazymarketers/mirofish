import type { Metadata } from "next";
import { settings } from "@/modules/business/overview";
import * as I from "@/modules/integrations";
import { whenWithTime } from "@/shared/format";
import { INDUSTRIES, KEEP_RECORDINGS, SIGN_OUT_AFTER } from "@/modules/business/options";
import { OwnerOnly } from "@/components/business/OwnerOnly";
import { dayMonth } from "@/shared/format";
import { asOwner, ownerPage } from "../owner";
import { SettingsView } from "./SettingsView";

export const metadata: Metadata = { title: "Settings" };

/** Design: flow-biz-11-settings. Sign-out choices stop at 8 hours: the security standard caps sessions there. */
export default async function Settings({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const actor = await ownerPage("business.settings");
  if (!actor) return <OwnerOnly />;
  const s = await asOwner(actor, (q, t) => settings(q, t));
  const { tab } = await searchParams;
  // Connections fail on their own tab, not over the whole page.
  const conns = await asOwner(actor, (q) => I.outreach.sequencerConnections(q)).catch(() => null);
  return (
    <SettingsView
      base={{ name: s.name, website: s.website, industry: s.industry, logo: s.logo, accent: s.accent, allowedDomain: s.allowedDomain, signOutAfter: s.signOutAfter, keepRecordings: s.keepRecordings }}
      requireMfa={s.requireMfa}
      closing={s.closingRequestedAt ? dayMonth(s.closingRequestedAt) : null}
      options={{ industries: [...INDUSTRIES], signOut: Object.keys(SIGN_OUT_AFTER), keep: [...KEEP_RECORDINGS] }}
      connections={conns && conns.map((c) => ({ providerKey: c.providerKey, providerName: c.providerName, connected: c.connected, label: c.label, status: c.status,
        liveUpdates: c.liveUpdates, lastEvent: c.lastEventAt ? whenWithTime(c.lastEventAt) : null, switchedOn: c.switchedOn, lentPlatformAccount: c.lentPlatformAccount }))}
      initialTab={tab}
    />
  );
}
