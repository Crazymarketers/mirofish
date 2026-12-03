import { createHash } from "node:crypto";
import type { OutreachActivity, OutreachProvider } from "../ports";

/** Email sequences on fictional in-memory state. Ids are stable per email so tests and demos are repeatable. */
const prospects = new Map<string, { sequences: Set<string>; paused: boolean; activity: OutreachActivity[] }>();
const idFor = (email: string) => "mo-" + createHash("sha256").update(email.trim().toLowerCase()).digest("hex").slice(0, 16);

export const mockOutreach: OutreachProvider = {
  async upsertProspect(p) {
    const externalId = idFor(p.email);
    if (!prospects.has(externalId)) prospects.set(externalId, { sequences: new Set(), paused: false, activity: [] });
    return { externalId };
  },
  async addToSequence(externalId, sequenceId) {
    const p = prospects.get(externalId);
    if (!p) throw new Error("Unknown prospect");
    p.sequences.add(sequenceId);
    p.activity.push({ at: new Date().toISOString(), kind: "sent" });
  },
  async pauseProspect(externalId) {
    const p = prospects.get(externalId);
    if (p) p.paused = true;
  },
  async getActivity(externalId, since) {
    return (prospects.get(externalId)?.activity ?? []).filter((a) => a.at >= since);
  },
};
