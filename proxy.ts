import { NextResponse, type NextRequest } from "next/server";

const COOKIE = "__Host-mf_session";
const PUBLIC = [/^\/staff-sign-in/, /^\/sign-in/, /^\/sign-up/, /^\/invite\//, /^\/_next\//, /^\/favicon/, /^\/api\/health$/];

/**
 * Fast first pass only: sends people with no session cookie to sign-in and sets security headers.
 * The real check (session + permission) runs on the server in requireActor() for every page and action.
 */
export function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const isPublic = PUBLIC.some((r) => r.test(pathname));
  let res: NextResponse;
  if (!isPublic && !req.cookies.has(COOKIE)) {
    const to = req.nextUrl.clone();
    to.pathname = pathname.startsWith("/console") ? "/staff-sign-in" : "/sign-in";
    to.search = "";
    res = NextResponse.redirect(to);
  } else {
    res = NextResponse.next();
  }
  const h = res.headers;
  h.set("X-Content-Type-Options", "nosniff");
  h.set("X-Frame-Options", "DENY");
  h.set("Referrer-Policy", "strict-origin-when-cross-origin");
  h.set("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  h.set("Cross-Origin-Opener-Policy", "same-origin");
  if (process.env.NODE_ENV === "production") h.set("Strict-Transport-Security", "max-age=63072000; includeSubDomains; preload");
  return res;
}

export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"] };
