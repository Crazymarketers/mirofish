import type { EngineOptions, ResearchEngine } from "../contract";
import { loadFigures, type CountryFigures } from "../figures";
import type { ResearchResultInput } from "../types";
import { httpEngine } from "./http";

/**
 * Market model, on the AgentSociety 2 service (engines/agentsociety, packages/agentsociety2 only). The job sends the
 * markets' World Bank figures with the run; the service seeds each market's agents from them and simulates buying over
 * the horizon.
 *
 * The engine can't invent a statistic: on the way out, any figures or World Bank evidence it returned are thrown away
 * and replaced with our own, from the cache. A reason based on a figure must then cite one of ours, or the result fails
 * validation (ResearchResultSchema checks every cited id).
 */
export function agentsocietyEngine(o: EngineOptions & { figuresFor?: (codes: string[]) => Promise<CountryFigures[]> } = {}): ResearchEngine {
  const figuresFor = o.figuresFor ?? ((codes: string[]) => loadFigures(codes, { cacheOnly: true }));
  return httpEngine({ key: "agentsociety", modelType: "market", scenario: "market_entry", urlEnv: "RESEARCH_AGENTSOCIETY_URL", finish: (r) => withOurFigures(r, figuresFor) }, o);
}

const EVIDENCE_MAX = 30;
type Mk = NonNullable<ResearchResultInput["market"]>["markets"][number];

async function withOurFigures(r: ResearchResultInput, figuresFor: (codes: string[]) => Promise<CountryFigures[]>): Promise<ResearchResultInput> {
  const markets = r.market?.markets;
  if (!Array.isArray(markets) || !Array.isArray(r.evidence)) return r; // the schema check will reject it
  const codes = [...new Set(markets.map((m) => String(m.countryCode ?? "").toUpperCase()).filter((c) => /^[A-Z]{2}$/.test(c)))];
  const ours = (await figuresFor(codes)).filter((c) => c.evidence && c.figures.length);
  const oursFor = (m: Mk) => ours.find((x) => x.countryCode === String(m.countryCode ?? "").toUpperCase());

  // A "figure" basis stands only when that market's own country has figures, and a reason must cite exactly those.
  // Anything else is relabelled AI judgement rather than passed off as a statistic.
  const fixed = markets.map((m) => {
    const c = oursFor(m);
    const id = c?.evidence?.id;
    const basis = <T extends { basis: string }>(x: T): T => (x.basis === "figure" && !c ? { ...x, basis: "ai_judgement" } : x);
    return {
      ...m,
      reasons: Array.isArray(m.reasons) ? m.reasons.map((x) => {
        if (x.basis !== "figure") return x;
        if (id && x.evidenceId === id) return x;
        const { evidenceId: _drop, ...rest } = x; void _drop;
        return { ...rest, basis: "ai_judgement" as const };
      }) : m.reasons,
      dimensions: m.dimensions && typeof m.dimensions === "object"
        ? Object.fromEntries(Object.entries(m.dimensions).map(([k, d]) => [k, d && typeof d === "object" ? basis(d as { basis: string }) : d])) as Mk["dimensions"]
        : m.dimensions,
      economicRisks: Array.isArray(m.economicRisks) ? m.economicRisks.map(basis) : m.economicRisks,
      figures: c ? c.figures.map((f) => ({ ...f, evidenceId: id!, countryLevel: m.kind !== "country" })) : [],
    };
  });

  // Engine evidence can't use our ids or claim to be a dataset; keep what is cited first, then the rest, within the limit.
  const engineEv = r.evidence.filter((e) => e.kind !== "dataset" && !String(e.id ?? "").startsWith("WB-"));
  const cited = new Set(fixed.flatMap((m) => (Array.isArray(m.reasons) ? m.reasons.map((x) => x.evidenceId) : [])).filter(Boolean));
  const ourEv = ours.map((c) => c.evidence!);
  const room = Math.max(1, EVIDENCE_MAX - ourEv.length);
  const keep = [...engineEv.filter((e) => cited.has(e.id)), ...engineEv.filter((e) => !cited.has(e.id))].slice(0, room);
  return { ...r, evidence: [...keep, ...ourEv], market: { ...r.market!, markets: fixed } };
}
