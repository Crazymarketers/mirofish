import type { Metadata } from "next";
import * as S from "@/modules/sales";
import { data, salesPage } from "../page-guard";
import { SearchView } from "./SearchView";

export const metadata: Metadata = { title: "Find prospects" };

/** Design: flow-sales-prospects (approved). Filters on the left, matches with the reason they fit on the right. */
export default async function FindProspects() {
  const actor = (await salesPage())!;
  const lists = data(await S.lists(actor)).map((l) => ({ id: l.id, name: l.name }));
  const cost = data(await S.revealCost(actor));
  return <SearchView lists={lists} industries={[...S.INDUSTRIES]} sizes={[...S.SIZE_BANDS]} revealCredits={cost.credits} />;
}
