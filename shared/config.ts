/** Public base URL for links in emails and payment redirects, without a trailing slash. */
export function appUrl(): string {
  const u = process.env.APP_URL ?? "http://localhost:3000";
  return u.replace(/\/+$/, "");
}
