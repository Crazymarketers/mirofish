import { NextResponse, type NextRequest } from "next/server";
import { cookies } from "next/headers";
import { getSession, revokeSession, SESSION } from "@/modules/identity/sessions";
import { withPlatform, withTenant } from "@/shared/db/tenant";
import { audit } from "@/shared/security/audit";
import { requestMeta } from "@/shared/security/request-context";

/** POST only, so a link or image elsewhere can't sign someone out. SameSite=Lax blocks cross-site POSTs carrying the cookie. */
export async function POST(req: NextRequest) {
  const jar = await cookies();
  const token = jar.get(SESSION.cookie)?.value;
  if (token) {
    const s = await getSession(token);
    if (s) {
      const meta = await requestMeta();
      const entry = { action: "auth.signed_out", ip: meta.ip, userAgent: meta.userAgent };
      if (s.role === "super_admin") await withPlatform({ userId: s.userId }, (q) => audit(q, entry));
      else if (s.tenantId) await withTenant({ tenantId: s.tenantId, userId: s.userId, role: s.role }, (q) => audit(q, entry));
    }
    await revokeSession(token);
  }
  jar.delete(SESSION.cookie);
  return NextResponse.redirect(new URL("/staff-sign-in", req.url), 303);
}
