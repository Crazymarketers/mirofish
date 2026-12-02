import { redirect } from "next/navigation";

/** The setup opens on its first screen. */
export default function SetupHome() { redirect("/app/sales/setup/outcomes"); }
