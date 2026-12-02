import { redirect } from "next/navigation";
// Phase 1 ships the platform console. Business and sales home pages come in Phases 2 and 3.
export default function Home() { redirect("/console"); }
