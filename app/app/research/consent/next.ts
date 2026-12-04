/** Where to send someone after they accept: only a page inside the business app, never another site or app area. */
export function safeNext(next: unknown): string {
  if (typeof next !== "string" || next.length > 200) return "/app";
  return /^\/app(\/[A-Za-z0-9_-]+)*(\?[A-Za-z0-9_=&%-]*)?$/.test(next) ? next : "/app";
}
