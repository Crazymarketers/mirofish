import { notFound } from "next/navigation";

/** Any marketing address without a page yet shows the marketing "not open yet" state inside the workspace. */
export default function Missing() { notFound(); }
