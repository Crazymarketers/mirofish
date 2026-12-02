import type { Metadata } from "next";
import { billing } from "@/modules/business/overview";
import { PAYMENT_GRACE_DAYS } from "@/modules/business/options";
import { OwnerOnly } from "@/components/business/OwnerOnly";
import { dayMonth, fullDate, money, num } from "@/shared/format";
import { asOwner, ownerPage } from "../owner";
import { BillingView } from "./BillingView";

export const metadata: Metadata = { title: "Billing" };

/** Design: flow-biz-08-billing */
export default async function Billing({ searchParams }: PageProps<"/app/billing">) {
  const actor = await ownerPage("billing.manage");
  if (!actor) return <OwnerOnly />;
  const b = await asOwner(actor, (q, t) => billing(q, t));
  const sp = await searchParams;
  const fee = b.plan ? money(b.plan.fee) : "$0";
  const failed = b.paymentFailedAt
    ? `The bank declined ${b.failedAmountCents ? money(b.failedAmountCents / 100) : "the payment"} on ${dayMonth(b.paymentFailedAt)}. Selling continues until ${dayMonth(new Date(b.paymentFailedAt.getTime() + PAYMENT_GRACE_DAYS * 86_400_000))}.`
    : null;
  return (
    <BillingView
      checkout={typeof sp.checkout === "string" ? sp.checkout : null}
      connected={b.connected}
      failed={failed}
      kpis={[
        ["Plan", b.plan?.name ?? "None", `${fee} a month`],
        ["Next invoice", fee, b.trialEndsAt ? `${dayMonth(b.trialEndsAt)}, when the trial ends` : b.renewsOn ? dayMonth(b.renewsOn) : "When you add a card"],
        ["Used this month", num(b.used), `credits · ${money(b.usedMoney)}`],
      ]}
      invoices={b.invoices.map((i) => ({ id: i.id, number: i.number, date: fullDate(i.issuedAt), amount: money(i.amountCents / 100), status: i.status === "paid" ? "Paid" : i.status === "open" ? (b.paymentFailedAt ? "Declined" : "Due") : i.status === "void" ? "Void" : "Unpaid", url: i.url }))}
      noInvoices={b.trialEndsAt ? `Your first one arrives when the trial ends on ${dayMonth(b.trialEndsAt)}.` : "Your first one arrives when your plan renews."}
      seats={{ used: b.seats, limit: b.seatLimit }}
      credits={num(b.credits)}
      days={b.daysLeft !== null ? `About ${num(b.daysLeft)} days at today’s pace` : "Not used yet"}
      card={b.card ? `${b.card.brand} ending ${b.card.last4}` : "None yet"}
    />
  );
}
