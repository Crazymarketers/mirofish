import type { Metadata } from "next";
import * as Disclaimer from "@/modules/disclaimer";
import { EmptyState } from "@/components/ui/States";
import { ButtonLink } from "@/components/ui/Button";
import { PageHeader } from "@/components/ui/Panel";
import { ownerPage } from "../../owner";
import { ConsentStep } from "./ConsentStep";
import { safeNext } from "./next";

export const metadata: Metadata = { title: "AI simulation disclaimer" };

/**
 * First-run consent for research. Research screens send people here (with ?next=) when the research module refuses with
 * field "consent": before their first experiment, and again after the disclaimer's version changes.
 */
export default async function Page({ searchParams }: { searchParams: Promise<{ next?: string | string[] }> }) {
  const next = safeNext((await searchParams).next);
  const actor = await ownerPage("research.workspace");
  if (!actor) return <EmptyState eyebrow="Research" title="Research isn’t part of your role" line="Ask the owner if you need something from research." />;
  const r = await Disclaimer.consentStatus(actor);
  if (!r.ok) return <EmptyState title="This page didn’t load" line={r.error} action={<ButtonLink href="/app/research/consent">Try again</ButtonLink>} />;
  const s = r.data;
  return (
    <div className="stack" style={{ gap: 24, maxWidth: 720 }}>
      <PageHeader eyebrow="Research" title="AI simulations" lede="Research results come from AI simulations of buyers. Please read this once before you run research." />
      {s.required ? (
        <>
          {s.acceptedVersion !== null && <p className="small" role="status">The disclaimer has changed since you last accepted it. Please read the new version.</p>}
          <ConsentStep version={s.version} checkbox={Disclaimer.DISCLAIMER.checkbox} full={Disclaimer.DISCLAIMER.full} next={next} />
        </>
      ) : (
        <EmptyState title="You’ve accepted the disclaimer"
          line={`You accepted version ${s.acceptedVersion} on ${s.acceptedAt!.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })}.`}
          action={<ButtonLink variant="lime" href={next}>Continue</ButtonLink>} />
      )}
    </div>
  );
}
