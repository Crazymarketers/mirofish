/**
 * Where to send someone after they accept: only a page inside the business app (/app, owners) or the marketing workspace
 * (/marketing), never another site or app area. Anything else goes to `fallback`.
 */
export function safeNext(next: unknown, fallback: "/app" | "/marketing" = "/app"): string {
  if (typeof next !== "string" || next.length > 200) return fallback;
  return /^\/(app|marketing)(\/[A-Za-z0-9_-]+)*(\?[A-Za-z0-9_=&%-]*)?$/.test(next) ? next : fallback;
}
