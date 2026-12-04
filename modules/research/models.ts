import type { ModelType } from "./types";

/**
 * The four research models as a business sees them (design: the "Research department" model cards, flow-client-05-ideas):
 * Ad, Idea, Reaction and Market, each with one plain question. Engine names never appear here.
 *
 * `modelType` is the research module's id for the model. The adapter threads are renaming those ids (ad_test, idea_test,
 * reaction, market); when they land, only the `modelType` values below change.
 */
export type ResearchModel = {
  key: "ad" | "idea" | "reaction" | "market";
  modelType: ModelType;
  name: string;
  question: string;
  description: string;
  /** The design's card style: dark (Ad, Market), light (Idea), lime (Reaction). */
  cls: string;
  /** What the options are for this model, and an example, in the wizard's Inputs step. */
  optionsLabel: string;
  optionsHint: string;
  /** Ads per test is a plan limit for the Ad model only. */
  optionsAreAds: boolean;
};

export const RESEARCH_MODELS: readonly ResearchModel[] = [
  { key: "ad", modelType: "buyer_panel", name: "Ad", question: "What should we say?", description: "Find out which ad, headline or creative will win.", cls: "model",
    optionsLabel: "Ads or headlines to test", optionsHint: "One per line, e.g. “Never miss a patient call again”", optionsAreAds: true },
  { key: "idea", modelType: "scenario_simulation", name: "Idea", question: "What should we build?", description: "Validate and refine a product, feature or business idea.", cls: "model m-idea",
    optionsLabel: "Price points or versions to test", optionsHint: "One per line, e.g. “$99 a month”. Test at least three prices.", optionsAreAds: false },
  { key: "reaction", modelType: "social_reaction", name: "Reaction", question: "What happens if we act?", description: "See how people will react to your news, brand or plan.", cls: "model m-market",
    optionsLabel: "Announcements or statements to test", optionsHint: "One per line, e.g. “Prices rise 8% from 1 March”", optionsAreAds: false },
  { key: "market", modelType: "market_simulation", name: "Market", question: "Where should we grow?", description: "Compare markets, audiences and growth opportunities.", cls: "model",
    optionsLabel: "Candidate markets (2 to 10)", optionsHint: "One per line, e.g. “Texas”, “Ontario”, “Lagos”", optionsAreAds: false },
];

export const modelByKey = (key: string | null | undefined) => RESEARCH_MODELS.find((m) => m.key === key) ?? null;
export const modelByType = (t: string) => RESEARCH_MODELS.find((m) => m.modelType === t) ?? null;
/** The model's business name for any research module id, falling back to the id's own label. */
export const modelName = (t: string) => modelByType(t)?.name ?? t;
