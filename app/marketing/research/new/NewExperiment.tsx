"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { ResearchModel } from "@/modules/research/models";
import type { WorkspaceLimits } from "@/modules/research";
import { num } from "@/shared/format";
import { runExperiment, saveExperiment } from "../actions";

const STEPS = ["Brief", "Audience", "Inputs", "Personas", "Cost", "Run"] as const;
type Step = 0 | 1 | 2 | 3 | 4 | 5;
type Form = { brief: string; who: string; industries: string; sizes: string; locations: string; titles: string; options: string; segments: string; questions: string; personas: number; rounds: number };
const lines = (s: string) => s.split(/\n|,/).map((x) => x.trim()).filter(Boolean);
const LIMITS = { options: 6, segments: 8, questions: 8 };

/**
 * The new experiment wizard. Steps 1–3 are checked here as the person types (blur) and again on the server when the draft
 * is saved; the draft is saved on leaving Inputs, so nothing is lost if they stop at the review steps.
 * Persona review and the credit estimate are filled in by the shared research layer when it lands; until then those steps
 * say what will happen, and never show made-up personas or prices.
 */
export function NewExperiment({ model: start, models, limits, consentPath }: { model: ResearchModel; models: ResearchModel[]; limits: WorkspaceLimits; consentPath: string }) {
  const router = useRouter();
  const [model, setModel] = useState(start);
  const [step, setStep] = useState<Step>(0);
  const [f, setF] = useState<Form>({ brief: "", who: "", industries: "", sizes: "", locations: "", titles: "", options: "", segments: "", questions: "",
    personas: Math.min(20, limits.maxPersonas), rounds: Math.min(2, limits.maxRounds) });
  const [err, setErr] = useState<Partial<Record<keyof Form | "form", string>>>({});
  const [busy, setBusy] = useState(false);
  const [id, setId] = useState<string | null>(null);
  /** The person hasn't accepted the AI simulation notice yet (the research module refuses with field "consent"). */
  const [needsConsent, setNeedsConsent] = useState(false);
  const set = <K extends keyof Form>(k: K, v: Form[K]) => { setF({ ...f, [k]: v }); setErr({ ...err, [k]: undefined, form: undefined }); if (id) setId(null); };
  const maxOptions = model.optionsAreAds ? Math.min(LIMITS.options, limits.maxAdsPerTest) : LIMITS.options;
  const left = Math.max(0, limits.maxExperimentsMonth - limits.usedThisMonth);

  function check(s: Step): Partial<Record<keyof Form, string>> {
    const e: Partial<Record<keyof Form, string>> = {};
    if (s === 0 && f.brief.trim().length < 20) e.brief = "Describe what you want to find out in at least 20 characters.";
    if (s === 1 && f.who.trim().length < 10) e.who = "Describe who the audience is in at least 10 characters.";
    if (s === 2) {
      const n = lines(f.options).length;
      if (n > maxOptions) e.options = `Up to ${maxOptions} ${model.optionsAreAds ? "ads on your plan" : "options"}.`;
      if (model.key === "market" && n < 2) e.options = "Add at least two markets to compare.";
      if (model.key === "idea" && n > 0 && n < 3) e.options = "Test at least three price points, or leave this empty.";
      if (lines(f.segments).length > LIMITS.segments) e.segments = `Up to ${LIMITS.segments} segments.`;
      if (lines(f.questions).length > LIMITS.questions) e.questions = `Up to ${LIMITS.questions} questions.`;
      if (f.personas < 5 || f.personas > limits.maxPersonas) e.personas = `Choose between 5 and ${limits.maxPersonas} personas.`;
      if (f.rounds < 1 || f.rounds > limits.maxRounds) e.rounds = `Choose between 1 and ${limits.maxRounds} rounds.`;
    }
    return e;
  }
  /** Server field names (e.g. "inputs.personaCount") onto this form's fields. */
  const FIELD: Record<string, [keyof Form, Step]> = { brief: ["brief", 0], "audience.description": ["who", 1], "audience.industries": ["industries", 1], "audience.locations": ["locations", 1],
    "audience.jobTitles": ["titles", 1], "audience.companySizes": ["sizes", 1], "inputs.options": ["options", 2], "inputs.segments": ["segments", 2], "inputs.questions": ["questions", 2],
    "inputs.personaCount": ["personas", 2], "inputs.rounds": ["rounds", 2] };

  async function next() {
    const e = check(step);
    if (Object.keys(e).length) { setErr(e); return; }
    if (step === 2 && !id) {
      setBusy(true);
      const r = await saveExperiment({
        modelType: model.modelType, brief: f.brief,
        audience: { description: f.who, industries: lines(f.industries), companySizes: lines(f.sizes), locations: lines(f.locations), jobTitles: lines(f.titles) },
        inputs: { options: lines(f.options), segments: lines(f.segments), questions: lines(f.questions), personaCount: f.personas, rounds: f.rounds },
      }).catch(() => ({ ok: false as const, error: "That didn’t go through. Nothing was saved. Try again." }));
      setBusy(false);
      if (!r.ok) {
        const m = "field" in r && r.field ? FIELD[r.field] : undefined;
        if (m) { setStep(m[1]); setErr({ [m[0]]: r.error }); } else { setErr({ form: r.error }); setNeedsConsent("field" in r && r.field === "consent"); }
        return;
      }
      setId(r.data.experimentId);
    }
    setStep((step + 1) as Step);
  }
  async function runIt() {
    if (!id) return;
    setBusy(true);
    const r = await runExperiment(id).catch(() => ({ ok: false as const, error: "That didn’t go through. The experiment is saved; try running it again." }));
    setBusy(false);
    if (!r.ok) { setErr({ form: r.error }); setNeedsConsent("field" in r && r.field === "consent"); return; }
    router.push(`/marketing/experiments/${id}`);
  }

  const field = (k: keyof Form, label: string, help: string, el: "input" | "textarea" = "input", required = false) => (
    <div className="field">
      <label htmlFor={`f-${k}`}>{label}{required ? "" : <span className="muted"> (optional)</span>}</label>
      {el === "textarea"
        ? <textarea id={`f-${k}`} className="input" rows={4} value={String(f[k])} onChange={(e) => set(k, e.target.value as never)} onBlur={() => setErr({ ...err, ...check(step) })}
            aria-invalid={!!err[k]} aria-describedby={`f-${k}-h${err[k] ? ` f-${k}-e` : ""}`} maxLength={k === "brief" ? 4000 : 2000} />
        : <input id={`f-${k}`} className="input" value={String(f[k])} onChange={(e) => set(k, e.target.value as never)} onBlur={() => setErr({ ...err, ...check(step) })}
            aria-invalid={!!err[k]} aria-describedby={`f-${k}-h${err[k] ? ` f-${k}-e` : ""}`} maxLength={1000} autoComplete="off" />}
      <span className="help" id={`f-${k}-h`}>{help}</span>
      {err[k] && <p className="ferr" id={`f-${k}-e`} role="alert">{err[k]}</p>}
    </div>
  );
  const number = (k: "personas" | "rounds", label: string, max: number, help: string) => (
    <div className="field" style={{ maxWidth: 220 }}>
      <label htmlFor={`f-${k}`}>{label}</label>
      <input id={`f-${k}`} className="input num" type="number" min={k === "personas" ? 5 : 1} max={max} value={f[k]} onChange={(e) => set(k, Number(e.target.value))}
        aria-invalid={!!err[k]} aria-describedby={`f-${k}-h${err[k] ? ` f-${k}-e` : ""}`} />
      <span className="help" id={`f-${k}-h`}>{help}</span>
      {err[k] && <p className="ferr" id={`f-${k}-e`} role="alert">{err[k]}</p>}
    </div>
  );

  return (
    <div className="stack s16">
      <div className="ti-h">
        <div><span className="eyebrow">New experiment · {model.name} model</span><h1>{model.question}</h1><p>{model.description}</p></div>
        <Link className="btn" href="/marketing/research">Back to research</Link>
      </div>
      <div className="onb two">
      <ol className="steps" aria-label="Steps" style={{ listStyle: "none", margin: 0, padding: 0 }}>
        {STEPS.map((l, i) => (
          <li key={l} className={"stp" + (i === step ? " on" : i < step ? " done" : "")} aria-current={i === step ? "step" : undefined}>
            <b aria-hidden="true">{i < step ? "✓" : i + 1}</b>{l}{i < step && <span className="sr-only"> (done)</span>}</li>))}
      </ol>

      <form className="panel pad stack s16" noValidate onSubmit={(e) => { e.preventDefault(); if (step < 5) void next(); else void runIt(); }} aria-busy={busy}>
        {step === 0 && <>
          <h2 className="h2">What do you want to find out?</h2>
          <div className="opts" role="group" aria-label="Research model">{models.map((m) => (
            <button key={m.key} type="button" className={"opt" + (m.key === model.key ? " on" : "")} aria-pressed={m.key === model.key} onClick={() => { setModel(m); setId(null); }}><b>{m.name}</b><span className="small muted">{m.question}</span></button>))}</div>
          {field("brief", "Brief", "What you sell or plan to do, and the decision this test should help you make. Plain words work best.", "textarea", true)}
        </>}
        {step === 1 && <>
          <h2 className="h2">Who should react?</h2>
          {field("who", "Audience", "Who they are, in a sentence, e.g. “Owners and office managers of independent dental clinics”.", "textarea", true)}
          {field("industries", "Industries", "Separate with commas, e.g. Dental clinics, Physiotherapy")}
          {field("sizes", "Company sizes", "e.g. 1-10, 11-50")}
          {field("locations", "Locations", "Countries, states or cities, e.g. Texas, Ontario")}
          {field("titles", "Job titles", "e.g. Practice owner, Office manager")}
        </>}
        {step === 2 && <>
          <h2 className="h2">What should they compare?</h2>
          {field("options", model.optionsLabel, `${model.optionsHint}. Up to ${maxOptions}.`, "textarea", model.key === "market")}
          {field("segments", "Segments to compare", "Groups within your audience, one per line, e.g. “Clinics with 1–10 staff”.", "textarea")}
          {field("questions", "Questions for the interviews", "What you want asked in the follow-up interviews, one per line.", "textarea")}
          <div className="row" style={{ gap: 16, flexWrap: "wrap" }}>
            {number("personas", "Personas", limits.maxPersonas, `5 to ${limits.maxPersonas} on your plan. More personas, steadier results.`)}
            {number("rounds", "Discussion rounds", limits.maxRounds, `1 to ${limits.maxRounds} on your plan.`)}
          </div>
        </>}
        {step === 3 && <>
          <h2 className="h2">Review the panel</h2>
          <p style={{ margin: 0 }}>A panel of <b>{f.personas}</b> simulated people, built from your audience and your own sales history:</p>
          <ul className="small" style={{ margin: 0 }}>
            <li>{f.who}</li>
            {lines(f.industries).length > 0 && <li>Industries: {lines(f.industries).join(", ")}</li>}
            {lines(f.locations).length > 0 && <li>Locations: {lines(f.locations).join(", ")}</li>}
            {lines(f.titles).length > 0 && <li>Job titles: {lines(f.titles).join(", ")}</li>}
          </ul>
          <div className="notice" role="note"><span className="grow">Each persona will be shown here to edit, remove or add to before you approve the panel. Until that arrives, the panel is built when the run starts, from the audience above.</span></div>
        </>}
        {step === 4 && <>
          <h2 className="h2">What it uses</h2>
          <div className="kpis k3">
            <div className="kpi"><span className="eyebrow">Experiments left this month</span><b className="num">{num(left)}</b><span className="delta">this one uses 1 of {num(limits.maxExperimentsMonth)}</span></div>
            <div className="kpi"><span className="eyebrow">Panel</span><b className="num">{f.personas}</b><span className="delta">personas · {f.rounds} {f.rounds === 1 ? "round" : "rounds"}</span></div>
            <div className="kpi"><span className="eyebrow">Credits</span><b className="num">—</b><span className="delta">estimate shown before you run, once research billing is on</span></div>
          </div>
        </>}
        {step === 5 && <>
          <h2 className="h2">Ready to run</h2>
          <p style={{ margin: 0 }}>The test runs in the background and takes a few minutes. You can leave this page; progress and results stay in Experiments.</p>
          <p className="small muted" style={{ margin: 0 }}>Results come from a simulated audience. Treat them as a guide to test with real customers, not a promise of what they’ll do.</p>
        </>}

        {err.form && <p className="ferr" role="alert">{err.form}{needsConsent && <> <Link href={`${consentPath}?next=${encodeURIComponent("/marketing/research/new?model=" + model.key)}`}>Read and accept the simulation notice</Link>.</>}</p>}
        <div className="row">
          {step > 0 && <button className="btn ghost" type="button" disabled={busy} onClick={() => { setErr({}); setStep((step - 1) as Step); }}>Back</button>}
          <span className="sp" />
          {id && step < 5 && <span className="small muted" role="status">Draft saved</span>}
          <button className="btn lime" type="submit" disabled={busy}>{busy ? (step === 5 ? "Starting…" : "Saving…") : step === 2 ? "Save and review panel" : step === 5 ? "Run experiment" : "Continue"}</button>
        </div>
      </form>
      </div>
    </div>
  );
}
