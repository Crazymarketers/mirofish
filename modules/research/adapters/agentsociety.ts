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
  const figuresFor = o.figuresFor ?? ((codes: string[]) => loadFigures(codes));
  return httpEngine({ key: "agentsociety", modelType: "market", scenario: "market_entry", urlEnv: "RESEARCH_AGENTSOCIETY_URL", finish: (r) => withOurFigures(r, figuresFor) }, o);
}

async function withOurFigures(r: ResearchResultInput, figuresFor: (codes: string[]) => Promise<CountryFigures[]>): Promise<ResearchResultInput> {
  const markets = r.market?.markets;
  if (!Array.isArray(markets) || !Array.isArray(r.evidence)) return r; // the schema check will reject it
  const codes = [...new Set(markets.map((m) => String(m.countryCode ?? "").toUpperCase()).filter((c) => /^[A-Z]{2}$/.test(c)))];
  const ours = await figuresFor(codes);
  const evidence = [
    ...r.evidence.filter((e) => e.kind !== "dataset"),
    ...ours.flatMap((c) => (c.evidence ? [c.evidence] : [])),
  ];
  return {
    ...r,
    evidence,
    market: {
      ...r.market!,
      markets: markets.map((m) => {
        const c = ours.find((x) => x.countryCode === String(m.countryCode ?? "").toUpperCase());
        const figures = c?.evidence ? c.figures.map((f) => ({ ...f, evidenceId: c.evidence!.id, countryLevel: m.kind !== "country" })) : [];
        return { ...m, figures };
      }),
    },
  };
}
