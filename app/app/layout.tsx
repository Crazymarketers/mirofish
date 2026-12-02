import type { ReactNode } from "react";
import { BizShell } from "@/components/business/BizShell";
import { OwnerOnly } from "@/components/business/OwnerOnly";
import { shell } from "@/modules/business/overview";
import { initials } from "@/shared/format";
import { asOwner, ownerPage } from "./owner";

export default async function BusinessLayout({ children }: { children: ReactNode }) {
  const actor = await ownerPage("business.settings");
  if (!actor) return <div className="pc bx" style={{ minHeight: "100vh", padding: "40px 16px", background: "#F8F7F4" }}><main id="main"><OwnerOnly /></main></div>;
  const s = await asOwner(actor, (q, t) => shell(q, t, actor.userId));
  return <BizShell business={s.business} me={s.me} initials={initials(s.me || s.business)} credits={s.credits}>{children}</BizShell>;
}
