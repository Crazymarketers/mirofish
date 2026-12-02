import "server-only";
import { cookies, headers } from "next/headers";
import { forbidden, redirect } from "next/navigation";
import { SESSION } from "@/modules/identity/sessions";
import { ForbiddenError, UnauthenticatedError } from "@/modules/identity/errors";
import type { Actor, Permission } from "@/modules/identity/permissions";
import { authorize, type RequestMeta } from "./guard";

export async function requestMeta(): Promise<RequestMeta> {
  const h = await headers();
  // Vercel sets x-forwarded-for; the first entry is the client.
  const ip = (h.get("x-forwarded-for") ?? "").split(",")[0].trim() || h.get("x-real-ip") || "unknown";
  return { ip: ip.slice(0, 100), userAgent: (h.get("user-agent") ?? "").slice(0, 400) };
}

export async function sessionToken(): Promise<string | undefined> {
  return (await cookies()).get(SESSION.cookie)?.value;
}

/**
 * Call at the top of every page and server action. Returns the actor, or redirects to sign-in,
 * or renders the permission-denied state. The UI never decides access; this does.
 */
export async function requireActor(
  perm: Permission,
  opts: { signIn?: string; target?: { tenantId?: string | null } } = {},
): Promise<Actor> {
  try {
    return await authorize(await sessionToken(), perm, await requestMeta(), opts.target);
  } catch (e) {
    if (e instanceof UnauthenticatedError) redirect(opts.signIn ?? (perm.startsWith("platform.") ? "/staff-sign-in" : "/sign-in"));
    if (e instanceof ForbiddenError) forbidden();
    throw e;
  }
}

export async function setSessionCookie(token: string, expiresAt: Date) {
  (await cookies()).set(SESSION.cookie, token, {
    httpOnly: true, secure: true, sameSite: "lax", path: "/", expires: expiresAt,
  });
}

export async function clearSessionCookie() {
  (await cookies()).delete(SESSION.cookie);
}
