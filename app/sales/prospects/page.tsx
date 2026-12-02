import type { Metadata } from "next";
import * as S from "@/modules/sales";
import { data, salesPage } from "../page-guard";
import { SearchView } from "./SearchView";

export const metadata: Metadata = { title: "Find prospects" };

/** Design: flow-sales-prospects (approved). Filters on the left, matches with the reason they fit on the right. */
export default async function FindProspects() {
  const actor = await salesPage();
  if (!actor) return null; // the layout shows the "not for your role" state
  const lists = data(await S.lists(actor)).map((l) => ({ id: l.id, name: l.name }));
  return <SearchView lists={lists} industries={[...S.INDUSTRIES]} sizes={[...S.SIZE_BANDS]} />;
}
