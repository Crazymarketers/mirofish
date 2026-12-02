import type { Metadata } from "next";
import Link from "next/link";
import { OwnerOnly } from "@/components/business/OwnerOnly";
import { ownerPage } from "../owner";

export const metadata: Metadata = { title: "Sales" };

/**
 * Design: flow-biz-07-sales. Deals, accounts and buyer tags come from the sales module (Phase 3), so this
 * shows the design's "No sales yet" state. "Open the sales app" appears with that app.
 */
export default async function Sales() {
  const actor = await ownerPage("business.settings");
  if (!actor) return <OwnerOnly />;
  return (
    <>
      <div className="ph"><div className="ph-l"><span className="eyebrow">Your team</span><h1 className="display d-m">Sales</h1><p className="lede">How the pipeline is moving and who is moving it.</p></div></div>
      <section className="panel empty">
        <h2 className="h2">No sales yet</h2>
        <span className="small" style={{ maxWidth: 420 }}>Invite a salesperson to start finding buyers. Their deals and calls show up here.</span>
        <Link className="btn lime" href="/app/team?invite=1">Invite someone</Link>
      </section>
    </>
  );
}
