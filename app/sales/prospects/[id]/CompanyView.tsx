"use client";
import Link from "next/link";
import { useState } from "react";
import { useRun } from "@/components/console/useRun";
import { useAddToList } from "@/components/sales/AddToList";
import { createLead, findMorePeople, revealContact } from "../../actions";

type Person = { id: string; name: string; title: string; email: string | null; phone: string; state: "hidden" | "ok" | "none"; isLead: boolean };
type Company = { id: string; name: string; industry: string; city: string; staff: string; refreshed: string; facts: string[][]; signals: string[][] };

export function CompanyView({ company, people, lists, cost }: { company: Company; people: Person[]; lists: { id: string; name: string }[]; cost: { credits: number; blocked: string | null } }) {
  const { fire, pending } = useRun();
  const [busy, setBusy] = useState<string | null>(null);
  const [sel, setSel] = useState<Record<string, boolean>>({});
  const add = useAddToList(lists);
  const picked = people.filter((p) => sel[p.id]).map((p) => p.id);
  const revealed = people.filter((p) => p.state === "ok").length;
  const price = `${cost.credits} ${cost.credits === 1 ? "credit" : "credits"}`;

  async function reveal(p: Person) { setBusy(p.id); await fire(revealContact({ contactId: p.id })); setBusy(null); }

  return (
    <div className="stack s20">
      <Link className="small" href="/sales/prospects">← Back to search</Link>
      <div className="ph">
        <div className="ph-l"><span className="eyebrow">{company.industry} · {company.city}</span><h1 className="h1">{company.name}</h1>
          <span className="row" style={{ gap: 6, flexWrap: "wrap" }}><span className="tag">{company.staff}</span><span className="tag">Data refreshed {company.refreshed}</span></span></div>
        <div className="ph-r">
          <button type="button" className="btn" disabled={pending} onClick={() => fire(findMorePeople({ companyId: company.id }))}>Find more people</button>
          <button type="button" className="btn lime" disabled={!picked.length} onClick={() => add.open({ contactIds: picked, label: `${picked.length} ${picked.length === 1 ? "person" : "people"}`, done: () => setSel({}) })}>
            {picked.length ? `Add ${picked.length} to a list` : "Add to a list"}</button>
        </div>
      </div>
      <div className="split r">
        <div className="stack s20">
          <section className="panel"><div className="panel-h"><h2 className="h2">About the company</h2></div>
            <dl className="list" style={{ margin: 0 }}>{company.facts.map(([l, v]) => <div key={l} className="row" style={{ justifyContent: "space-between", gap: 12, padding: "12px 16px", borderBottom: "1px solid #E4E2DC" }}><dt className="small muted">{l}</dt><dd className="small" style={{ margin: 0, fontWeight: 700, textAlign: "right" }}>{v}</dd></div>)}</dl>
          </section>
          <section className="panel"><div className="panel-h"><h2 className="h2">Why now</h2></div>
            {company.signals.length ? <div className="list">{company.signals.map(([t, w]) => <div key={t} className="stack s4" style={{ padding: "12px 16px", borderBottom: "1px solid #E4E2DC" }}><b className="small">{t}</b><span className="tiny muted">{w}</span></div>)}</div>
              : <div className="panel empty" style={{ border: 0 }}><b>No recent signals</b><span className="small muted">They still match your filters. Open with what they do, not what changed.</span></div>}
          </section>
        </div>
        <section className="panel">
          <div className="panel-h"><div className="stack s4"><h2 className="h2">People at {company.name}</h2><span className="small muted">{people.length} people found · {revealed} revealed · {price} per reveal</span></div></div>
          {cost.blocked && people.some((p) => p.state === "hidden") && <div className="notice alert" role="status" style={{ margin: 16 }}><span className="grow">{cost.blocked}</span></div>}
          {people.length ? (
            <div className="tbl-wrap" style={{ border: 0 }}>
              <table className="tbl">
                <thead><tr><th><span className="sr-only">Select</span></th><th>Person</th><th>Email</th><th>Phone</th><th><span className="sr-only">Contact details</span></th></tr></thead>
                <tbody>{people.map((p) => (
                  <tr key={p.id} className={sel[p.id] ? "sel" : undefined}>
                    <td><input type="checkbox" checked={!!sel[p.id]} onChange={() => setSel({ ...sel, [p.id]: !sel[p.id] })} aria-label={`Select ${p.name}`} style={{ width: 18, height: 18, accentColor: "#111" }} /></td>
                    <td className="nm">{p.name}<small>{p.title}</small></td>
                    <td className="small mono">{p.email ?? "—"}</td>
                    <td className="small mono">{p.phone}</td>
                    <td><span className="row" style={{ gap: 6, flexWrap: "nowrap" }}>
                      {p.state === "hidden" && <button type="button" className="btn sm" disabled={busy === p.id || !!cost.blocked} onClick={() => reveal(p)} aria-label={`Reveal contact details for ${p.name}, costs ${price}`}>{busy === p.id ? "Revealing…" : `Reveal · ${price}`}</button>}
                      {p.state === "ok" && <span className="tag ok">Verified</span>}
                      {p.state === "none" && <span className="tag alert">No verified email · not charged</span>}
                      {p.isLead ? <span className="tag lime">Lead</span> : p.state === "ok" && <button type="button" className="btn sm ghost" onClick={() => fire(createLead({ contactId: p.id }))}>Make my lead</button>}
                    </span></td>
                  </tr>))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="panel empty" style={{ border: 0 }}><span className="eyebrow">No people yet</span><h3 className="h3">We haven’t found anyone at this company.</h3><span className="small muted">Look for more people, or add the company to a list and check back after the next refresh.</span></div>
          )}
          <span className="tiny muted" style={{ display: "block", padding: "12px 16px" }}>Email and phone stay hidden until you reveal them. Each reveal costs {price}, and nothing is charged when no verified detail is found. People who opted out never appear.</span>
        </section>
      </div>
      {add.drawer}
    </div>
  );
}
