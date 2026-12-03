import type { CallOpts } from "./common";

export type ProspectInput = { email: string; firstName: string; lastName: string; company: string; title?: string };
export type OutreachActivity = { at: string; kind: "sent" | "opened" | "replied" | "bounced" | "unsubscribed"; threadId?: string };

/** Email sequences: push a prospect, enrol them, pause them, read what happened. */
export interface OutreachProvider {
  upsertProspect(p: ProspectInput, o: CallOpts): Promise<{ externalId: string }>;
  addToSequence(externalId: string, sequenceId: string, o: CallOpts): Promise<void>;
  pauseProspect(externalId: string, o: CallOpts): Promise<void>;
  getActivity(externalId: string, since: string, o: CallOpts): Promise<OutreachActivity[]>;
}
