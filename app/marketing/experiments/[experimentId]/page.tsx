import type { Metadata } from "next";
import { notFound } from "next/navigation";
import * as Research from "@/modules/research";
import { requireActor } from "@/shared/security/request-context";
import { LiveProgress } from "./LiveProgress";

export const metadata: Metadata = { title: "Experiment" };

/** Live progress through the run protocol, then a link to the results page. Another business's id is simply not found. */
export default async function ExperimentPage({ params }: PageProps<"/marketing/experiments/[experimentId]">) {
  const actor = await requireActor("research.workspace");
  const { experimentId } = await params;
  const p = await Research.progress(actor, experimentId);
  if (!p.ok) notFound();
  return <LiveProgress initial={p.data} />;
}
