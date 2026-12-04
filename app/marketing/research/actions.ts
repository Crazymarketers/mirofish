"use server";
import { revalidatePath } from "next/cache";
import * as Research from "@/modules/research";
import { requireActor, requestMeta } from "@/shared/security/request-context";

/**
 * Research workspace actions. Each checks research.workspace on the server here (requireActor answers 403) and again
 * inside the research module, which also scopes everything to the signed-in person's business.
 */
const who = () => requireActor("research.workspace");

export async function saveExperiment(input: Parameters<typeof Research.createExperiment>[2]) {
  const r = await Research.createExperiment(await who(), await requestMeta(), input);
  revalidatePath("/marketing/experiments");
  return r;
}
export async function runExperiment(id: string) {
  const r = await Research.run(await who(), await requestMeta(), id);
  revalidatePath(`/marketing/experiments/${id}`);
  return r;
}
export async function cancelExperiment(id: string) {
  const r = await Research.cancel(await who(), await requestMeta(), id);
  revalidatePath(`/marketing/experiments/${id}`);
  return r;
}
/** Polled by the live progress screen while a run is going. */
export async function experimentProgress(id: string) {
  return Research.progress(await who(), id);
}
