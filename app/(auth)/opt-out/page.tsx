import type { Metadata } from "next";
import { OptOut } from "./OptOut";

export const metadata: Metadata = { title: "Stop hearing from us" };

/** Public: anyone can opt out of contact from every business on ProveAndLaunch, and ask for their data to be deleted. */
export default function Page() {
  return <OptOut />;
}
