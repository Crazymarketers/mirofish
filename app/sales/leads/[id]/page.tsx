import type { Metadata } from "next";
import { notFound } from "next/navigation";
import * as S from "@/modules/sales";
import * as AI from "@/modules/ai";
import { phoneLine } from "@/modules/integrations";
import { asActor } from "@/shared/security/guard";
import { due, whenWithTime } from "@/shared/format";
import { data, salesPage } from "../../page-guard";
import { LeadView } from "./LeadView";
import type { AssistantData } from "./AssistantPanel";

export const metadata: Metadata = { title: "Lead" };

/** Design: Lead-z369. Contact, why now, next step, history, and logging calls with outcome tags. */
export default async function Lead({ params }: { params: Promise<{ id: string }> }) {
  const actor = (await salesPage())!;
  const { id } = await params;
  const d = data(await S.leadDetail(actor, id));
  if (!d) notFound();
  const team = actor.role === "owner" ? data(await S.sellers(actor)) : [];
  const l = d.lead;
  const ai = data(await AI.assistantFor(actor, id));
  const base = (x: AI.Suggestion) => ({ id: x.id, status: x.status, sources: x.sources, flags: x.flags, when: whenWithTime(x.createdAt) });
  const assistant: AssistantData = ai && {
    engine: ai.engine,
    brief: ai.brief && { ...(ai.brief.content as AI.Brief), ...base(ai.brief) },
    followUp: ai.followUp && { ...(ai.followUp.content as AI.FollowUp), ...((ai.followUp.content as { approved?: { subject: string; body: string } }).approved ?? {}), ...base(ai.followUp) },
    summary: ai.summary && { ...(ai.summary.content as AI.Summary), ...base(ai.summary) },
  };
  // Click-to-call shows only once the rep has connected their own RingCentral. Reps who haven't see nothing here, so the
  // name only appears to people whose business uses it (they connect it in Your settings).
  const line = await asActor(actor, (q) => phoneLine.mine(q));
  const calling = line.connected ? (line.status === "active" ? "ready" : "reconnect") : "off";
  const insight = ai?.brief ? (ai.brief.content as AI.Brief).research[0]?.text ?? "" : "";
  return (
    <LeadView
      lead={{ id: l.id, name: l.name, title: l.title, company: l.company, city: l.city, email: l.email, phone: l.phone, stage: l.stage, valueCents: l.valueCents,
        nextStep: l.nextStep, nextAt: l.nextAt ? due(l.nextAt) : "", overdue: !!l.nextAt && l.nextAt < new Date(), owner: d.ownerName, ownerId: l.ownerId,
        lastOutcome: l.lastOutcome ? S.OUTCOME_LABEL[l.lastOutcome] : "", size: d.company ? `${d.company.staff} staff · ${d.company.sizeBand}` : "—",
        signals: d.company?.signals.map((s) => `${s.text} · ${s.when}`) ?? [], website: d.company?.website ?? null,
        insight, hot: ai?.hot ? ai.hot.reasons.join(" · ") : "", optedOut: d.optedOut }}
      assistant={d.optedOut ? null : assistant}
      history={d.activity.map((a) => ({ id: a.id, when: whenWithTime(a.at), text: [S.KIND_LABEL[a.kind] ?? a.kind, a.outcome ? S.OUTCOME_LABEL[a.outcome] : "", a.notes].filter(Boolean).join(" · "), by: a.by }))}
      outcomes={S.OUTCOMES.map((o) => [o, S.OUTCOME_LABEL[o]])}
      team={team}
      calling={calling}
    />
  );
}
