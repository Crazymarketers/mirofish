"use client";
import Link from "next/link";
import { useEffect, useState, useTransition } from "react";
import { AuthFrame } from "@/components/business/AuthFrame";
import { finishOnboarding } from "./actions";

const okMail = (e: string) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e.trim());
const foc = (id: string) => setTimeout(() => document.getElementById(id)?.focus(), 30);
const KEY = "mf-onboard";
type Draft = { st: number; n: string; ind: string; size: string; e: string };

/** Design: flow-biz-02-onboard. Steps 1–2 stay in this browser until the last step creates the business. */
export function Onboard({ industries, sizes, finished = false }: { industries: string[]; sizes: string[]; finished?: boolean }) {
  const [d, setD] = useState<Draft>({ st: 1, n: "", ind: "", size: "", e: "" });
  const [err, setErr] = useState<{ en?: string; ei?: string; es?: string; ee?: string; gone?: boolean }>({});
  const [done, setDone] = useState<{ name: string; invited: boolean } | null>(null);
  const [busy, go] = useTransition();
  // Restore an unfinished draft after a reload (per-browser convenience only).
  useEffect(() => {
    // Storage only exists in the browser, so the draft can only be read after hydration.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    try { const x = JSON.parse(sessionStorage.getItem(KEY) ?? "null") as Draft | null; if (x?.st) setD(x); } catch { /* storage blocked */ }
  }, []);
  const up = (p: Partial<Draft>) => setD((o) => { const n = { ...o, ...p }; try { sessionStorage.setItem(KEY, JSON.stringify(n)); } catch { /* storage blocked */ } return n; });

  const finish = (invite: boolean) => go(async () => {
    const r = await finishOnboarding({ business: d.n, industry: d.ind, teamSize: d.size, inviteEmail: invite ? d.e : null });
    if (r.ok) { try { sessionStorage.removeItem(KEY); } catch { /* storage blocked */ } setDone(r); return; }
    setErr(r); up({ st: r.step }); foc(r.step === 1 ? (r.en ? "n" : "ind") : r.step === 3 ? "e" : "sz0");
  });

  const next = (ev: React.FormEvent) => {
    ev.preventDefault();
    if (d.st === 1) {
      const en = d.n.trim() ? "" : "Enter your business name.", ei = d.ind ? "" : "Choose an industry. Pick Other if none fits.";
      if (en || ei) { setErr({ en, ei }); foc(en ? "n" : "ind"); return; }
      up({ st: 2 });
    } else if (d.st === 2) {
      if (!d.size) { setErr({ es: "Choose a team size." }); return; }
      up({ st: 3 }); foc("e");
    } else {
      if (!okMail(d.e)) { setErr({ ee: "Enter an email like name@business.com, or skip for now." }); foc("e"); return; }
      finish(true);
    }
  };

  // `finished`: the business already exists (a reload after the last step), so only the way on is left.
  if (done || finished) return (
    <AuthFrame title="Three short steps." lede="You can change all of this later.">
      <div className="box">
        <h2 className="h1">{done ? `${done.name} is ready` : "Your business is ready"}</h2>
        <p>{done?.invited ? "The invitation is on its way. You have 14 days to try the Starter plan." : "You have 14 days to try the Starter plan."}</p>
        <p className="small muted">Owners turn on two-step sign-in first. It takes a minute.</p>
        <Link className="btn lime wide" href="/sign-in?setup=1">Open dashboard</Link>
      </div>
    </AuthFrame>
  );

  return (
    <AuthFrame title="Three short steps." lede="You can change all of this later.">
      <form noValidate onSubmit={next} aria-busy={busy}>
        <ol className="wiz" aria-label="Steps">{["Business", "Team size", "First invite"].map((l, i) => (
          <li key={l} className={d.st === i + 1 ? "on" : d.st > i + 1 ? "dn" : ""} aria-current={d.st === i + 1 ? "step" : undefined}>{i + 1}. {l}</li>))}</ol>
        {err.gone && <p className="ferr" role="alert">That took too long, so we stopped for safety. <Link href="/sign-up">Start again</Link>.</p>}
        {d.st === 1 && <>
          <h2 className="h1">Your business</h2>
          <div className="field"><label htmlFor="n">Business name</label>
            <input id="n" className="input" value={d.n} maxLength={200} onChange={(x) => { up({ n: x.target.value }); setErr({ ...err, en: "" }); }} aria-invalid={!!err.en} aria-describedby={err.en ? "nx" : undefined} autoComplete="organization"
              onBlur={() => { if (!d.n.trim()) setErr({ ...err, en: "Enter your business name." }); }} />
            {err.en && <p className="ferr" id="nx" role="alert">{err.en}</p>}</div>
          <div className="field"><label htmlFor="ind">Industry</label>
            <select id="ind" className="select" value={d.ind} onChange={(x) => { up({ ind: x.target.value }); setErr({ ...err, ei: "" }); }} aria-invalid={!!err.ei} aria-describedby={err.ei ? "indx" : undefined}>
              <option value="">Choose one</option>{industries.map((o) => <option key={o}>{o}</option>)}</select>
            {err.ei && <p className="ferr" id="indx" role="alert">{err.ei}</p>}</div>
        </>}
        {d.st === 2 && <>
          <h2 className="h1">How big is your team?</h2>
          <div className="opts" role="group" aria-label="Team size" aria-describedby={err.es ? "szx" : undefined}>{sizes.map((l, i) => (
            <button key={l} id={`sz${i}`} type="button" className={"opt" + (d.size === l ? " on" : "")} aria-pressed={d.size === l} onClick={() => { up({ size: l }); setErr({}); }}><b>{l}</b></button>))}</div>
          {err.es && <p className="ferr" id="szx" role="alert">{err.es}</p>}
        </>}
        {d.st === 3 && <>
          <h2 className="h1">Invite your first salesperson</h2>
          <p className="muted">They get a link to join {d.n.trim()}.</p>
          <div className="field"><label htmlFor="e">Their work email</label>
            <input id="e" className="input" value={d.e} onChange={(x) => { up({ e: x.target.value }); setErr({ ...err, ee: "" }); }} aria-invalid={!!err.ee} aria-describedby={err.ee ? "ex" : undefined} type="email" autoComplete="off" spellCheck={false} maxLength={320} />
            {err.ee && <p className="ferr" id="ex" role="alert">{err.ee}</p>}</div>
        </>}
        <div className="row">
          {d.st > 1 && <button className="btn ghost" type="button" onClick={() => { setErr({}); up({ st: d.st - 1 }); }}>Back</button>}
          <span className="sp" />
          {d.st === 3 && <button className="btn quiet" type="button" disabled={busy} onClick={() => finish(false)}>Skip for now</button>}
          <button className="btn lime" type="submit" disabled={busy}>{d.st === 3 ? "Send invite" : "Continue"}</button>
        </div>
      </form>
    </AuthFrame>
  );
}
