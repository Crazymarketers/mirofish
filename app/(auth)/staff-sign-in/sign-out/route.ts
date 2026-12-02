import type { NextRequest } from "next/server";
import { signOut } from "../../sign-out";

/** POST only, so a link or image elsewhere can't sign someone out. SameSite=Lax blocks cross-site POSTs carrying the cookie. */
export async function POST(req: NextRequest) {
  return signOut(req, "/staff-sign-in");
}
