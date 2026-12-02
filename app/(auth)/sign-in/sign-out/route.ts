import type { NextRequest } from "next/server";
import { signOut } from "../../sign-out";

/** POST only, so a link or image elsewhere can't sign someone out. */
export async function POST(req: NextRequest) {
  return signOut(req, "/sign-in");
}
