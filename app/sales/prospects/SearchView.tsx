"use client";
import Link from "next/link";
import { useState, useTransition, type FormEvent } from "react";
import { useAddToList } from "@/components/sales/AddToList";
import { searchCompanies } from "../actions";

type Row = { id: string; name: string; industry: string; city: string; staff: number; why: string; people: number; inList: boolean };
const LOCATIONS = ["TX", "Austin, TX", "Dallas, TX", "Houston, TX", "San Antonio, TX", "Fort Worth, TX", ""];
const SIGNALS: [string, string][] = [["hiring", "Hiring now"], ["expanding", "Opened a new location"], ["website", "New or updated website"]];

export function SearchView({ lists, industries, sizes, revealCredits }: { lists: { id: string; name: string }[]; industries: string[]; sizes: string[]; revealCredits: number }) {
  const [ind, setInd] = useState(industries[0]);
  const [loc, setLoc] = useState("TX");
  const [size, setSize] = useState("");
  const [kw, setKw] = useState("");
  const [sig, setSig] = useState<Record<string, boolean>>({});
  const [rows, setRows] = useState<Row[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [label, setLabel] = useState("");
  const [sel, setSel] = useState<Record<string, boolean>>({});
  const [loading, start] = useTransition();
  const add = useAddToList(lists);
  const picked = (rows ?? []).filter((r) => sel[r.id] && !r.inList).map((r) => r.id);

  function run(e?: FormEvent) {
    e?.preventDefault();
    setErr(null);
    const filters = { industry: ind as "Software", location: loc || undefined, size: (size || undefined) as "1–10" | undefined, keywords: kw.trim() || undefined,
      signals: SIGNALS.filter(([k]) => sig[k]).map(([k]) => k as "hiring") };
    start(async () => {
      try {
        const r = await searchCompanies(filters);
        if (!r.ok) { setErr(r.error); setRows(null); return; }
        setRows(r.rows); setSel({}); setLabel([ind, loc || "Anywhere", size ? `${size} staff` : "Any size"].join(" · "));
      } catch { setErr("We couldn’t reach the company data just now. Nothing was charged. Try again."); setRows(null); }
    });
  }
  const clear = () => { setSize(""); setKw(""); setSig({}); setLoc("TX"); };

  return (
    <div className="stack s20">
      <div className="ph"><div className="ph-l"><span className="eyebrow">Prospect search · find companies that look like your best customers</span><h1 className="h1">Find prospects</h1></div>
        <div className="ph-r"><Link className="btn" href="/sales/lists">Prospect lists</Link><span className="tag">Data refreshed when you search</span>
          <button type="button" className="btn lime" disabled={!picked.length} onClick={() => add.open({ companyIds: picked, label: `${picked.length} ${picked.length === 1 ? "company" : "companies"}`, done: () => { setRows((rs) => rs?.map((r) => (picked.includes(r.id) ? { ...r, inList: true } : r)) ?? null); setSel({}); } })}>
            {picked.length ? `Add ${picked.length} to a list` : "Add to a list"}</button></div></div>
      <div className="split r">
        <form className="panel" onSubmit={run} noValidate aria-labelledby="who">
          <div className="panel-h"><h2 className="h2" id="who">Who are you looking for?</h2></div>
          <div className="stack" style={{ padding: 16, gap: 16 }}>
            <div className="field"><label htmlFor="f-ind">Industry</label><select id="f-ind" className="select" value={ind} onChange={(e) => setInd(e.target.value)}>{industries.map((o) => <option key={o}>{o}</option>)}</select></div>
            <div className="field"><label htmlFor="f-loc">Location</label><select id="f-loc" className="select" value={loc} onChange={(e) => setLoc(e.target.value)}>{LOCATIONS.map((o) => <option key={o} value={o}>{o === "TX" ? "Texas" : o || "Anywhere in the US"}</option>)}</select></div>
            <div className="field"><label htmlFor="f-size">Company size</label><select id="f-size" className="select" value={size} onChange={(e) => setSize(e.target.value)}><option value="">Any size</option>{sizes.map((o) => <option key={o} value={o}>{o} staff</option>)}</select></div>
            <div className="field"><label htmlFor="f-kw">Keywords</label><input id="f-kw" className="input" maxLength={120} placeholder="e.g. whitening, financing" value={kw} onChange={(e) => setKw(e.target.value)} /></div>
            <fieldset style={{ border: 0, padding: 0, margin: 0, display: "flex", flexDirection: "column", gap: 8 }}>
              <legend className="eyebrow" style={{ marginBottom: 8 }}>Buying signals</legend>
              {SIGNALS.map(([k, l]) => <label key={k} className="row" style={{ gap: 8 }}><input type="checkbox" checked={!!sig[k]} onChange={() => setSig({ ...sig, [k]: !sig[k] })} style={{ width: 18, height: 18, accentColor: "#111" }} /><span className="small">{l}</span></label>)}
            </fieldset>
            <button type="submit" className="btn" disabled={loading}>{loading ? "Searching…" : "Search"}</button>
            <span className="tiny muted">Searching is free. Contact details are revealed one person at a time on the company page, for {revealCredits} {revealCredits === 1 ? "credit" : "credits"} each.</span>
          </div>
        </form>
        <section className="panel" aria-live="polite">
          <div className="panel-h"><div className="stack s4"><h2 className="h2">{rows && !loading ? `${rows.length} ${rows.length === 1 ? "company" : "companies"} found` : "Results"}</h2>
            <span className="small muted">{rows && !loading ? label : "Matches show here with the reason each one fits."}</span></div></div>
          {loading ? (
            <div className="stack" style={{ padding: 16, gap: 8 }} aria-busy="true" aria-label="Searching">{[1, 2, 3, 4, 5].map((i) => <span key={i} className="sk" style={{ height: 44, display: "block" }} />)}</div>
          ) : err ? (
            <div className="panel empty" style={{ border: 0 }} role="alert"><span className="eyebrow">Search didn’t finish</span><h3 className="h3">{err}</h3><span className="small muted">Your filters are kept.</span><button type="button" className="btn" onClick={() => run()}>Try again</button></div>
          ) : !rows ? (
            <div className="panel empty" style={{ border: 0 }}><span className="eyebrow">Start here</span><h3 className="h3">Pick an industry and a place, then search.</h3><span className="small muted">Companies already on your do-not-contact list are left out.</span></div>
          ) : !rows.length ? (
            <div className="panel empty" style={{ border: 0 }}><span className="eyebrow">No matches</span><h3 className="h3">No companies match all of these filters.</h3><span className="small muted">Try a wider size range or remove a buying signal.</span><button type="button" className="btn" onClick={clear}>Clear filters</button></div>
          ) : (
            <div className="tbl-wrap" style={{ border: 0 }}>
              <table className="tbl">
                <thead><tr><th><span className="sr-only">Select</span></th><th>Company</th><th>Size</th><th>Why they match</th><th>People found</th><th><span className="sr-only">Open</span></th></tr></thead>
                <tbody>{rows.map((p) => (
                  <tr key={p.id} className={sel[p.id] ? "sel" : undefined}>
                    <td><input type="checkbox" checked={!!sel[p.id] || p.inList} disabled={p.inList} onChange={() => setSel({ ...sel, [p.id]: !sel[p.id] })} aria-label={`Select ${p.name}`} style={{ width: 18, height: 18, accentColor: "#111" }} /></td>
                    <td className="nm">{p.name}<small>{p.industry} · {p.city}</small></td>
                    <td className="small">{p.staff} staff</td>
                    <td className="small">{p.why}</td>
                    <td><span className={p.inList ? "tag ok" : "tag"}>{p.inList ? "In a list" : `${p.people} people`}</span></td>
                    <td><Link className="btn sm" href={`/sales/prospects/${p.id}`} aria-label={`View ${p.name}`}>View company</Link></td>
                  </tr>))}
                </tbody>
              </table>
            </div>
          )}
          <span className="tiny muted" style={{ display: "block", padding: "12px 16px" }}>Companies on your do-not-contact list are left out. Ones already in a list are marked.</span>
        </section>
      </div>
      {add.drawer}
    </div>
  );
}
