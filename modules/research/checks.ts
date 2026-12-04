import type { Audience, ExperimentInputs, MarketInputs, ModelType, ReactionInputs, ResearchResult } from "./types";

/**
 * An engine's result must answer the question the business asked. These checks run after the schema check, against
 * the experiment's own inputs: an engine can't swap the markets, the stakeholder groups, the horizon or the kind of
 * announcement, and can't invent buyers where the design says there are none. Any mismatch fails the run.
 */
export function checkAgainstInputs(m: ModelType, inputs: ExperimentInputs, audience: Audience, r: ResearchResult): string[] {
  const issues: string[] = [];
  const same = (a: string[], b: string[]) => a.length === b.length && [...a].sort().every((x, i) => x === [...b].sort()[i]);
  if (m === "market" && r.market) {
    const x = inputs as MarketInputs;
    const key = (k: { name: string; countryCode: string; kind: string }) => `${k.name.trim().toLowerCase()}|${k.countryCode}|${k.kind}`;
    if (!same(r.market.markets.map(key), x.markets.map(key))) issues.push("market: the markets aren't the ones asked about");
    if (r.market.horizonMonths !== x.horizonMonths) issues.push("market: the horizon isn't the one asked for");
    if ((x.product.sells === "b2c" || audience.jobTitles.length === 0) && r.buyerProfile !== null) issues.push("buyerProfile: there are no buyers to profile for this market run");
  }
  if (m === "reaction" && r.reaction) {
    const x = inputs as ReactionInputs;
    const labels = x.stakeholders.map((g) => g.label.toLowerCase());
    if (!same(r.reaction.groups.map((g) => g.label.toLowerCase()), labels)) issues.push("reaction: the groups aren't the stakeholders asked about");
    if (r.reaction.timeline.some((p) => p.groups.some((g) => !labels.includes(g.group.toLowerCase())))) issues.push("reaction: the timeline names a group that wasn't asked about");
    if (r.reaction.announcementType !== x.announcementType) issues.push("reaction: a different kind of announcement");
  }
  return issues;
}

/** The price shown is always the one the business entered, with our own dollar conversion (null when we can't convert). */
export function withEnteredPrice(r: ResearchResult, inputs: MarketInputs, yearlyUsd: number | null): ResearchResult {
  if (!r.market) return r;
  return { ...r, market: { ...r.market, price: { ...inputs.product.price, yearlyUsd: yearlyUsd === null ? null : Math.round(yearlyUsd * 100) / 100 } } };
}
