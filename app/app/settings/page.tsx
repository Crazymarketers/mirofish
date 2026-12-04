import type { Metadata } from "next";
import { settings } from "@/modules/business/overview";
import { INDUSTRIES, KEEP_RECORDINGS, SIGN_OUT_AFTER } from "@/modules/business/options";
import { OwnerOnly } from "@/components/business/OwnerOnly";
import { dayMonth } from "@/shared/format";
import { phoneLine } from "@/modules/integrations";
import { asOwner, ownerPage } from "../owner";
import { SettingsView } from "./SettingsView";

export const metadata: Metadata = { title: "Settings" };

/** Design: flow-biz-11-settings. Sign-out choices stop at 8 hours: the security standard caps sessions there. */
export default async function Settings() {
  const actor = await ownerPage("business.settings");
  if (!actor) return <OwnerOnly />;
  const s = await asOwner(actor, (q, t) => settings(q, t));
  const rc = await asOwner(actor, (q) => phoneLine.announcementStatus(q));
  return (
    <SettingsView
      base={{ name: s.name, website: s.website, industry: s.industry, logo: s.logo, accent: s.accent, allowedDomain: s.allowedDomain, signOutAfter: s.signOutAfter, keepRecordings: s.keepRecordings }}
      requireMfa={s.requireMfa}
      ringCentral={rc.available || rc.enabled ? { enabled: rc.enabled, confirmed: !!rc.confirmedAt, confirmedOn: rc.confirmedAt ? dayMonth(rc.confirmedAt) : null } : null}
      closing={s.closingRequestedAt ? dayMonth(s.closingRequestedAt) : null}
      options={{ industries: [...INDUSTRIES], signOut: Object.keys(SIGN_OUT_AFTER), keep: [...KEEP_RECORDINGS] }}
    />
  );
}
