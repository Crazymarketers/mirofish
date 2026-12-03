// No node:net here, so this runs the same on Cloudflare Workers and Node.
const V4 = /^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}$/;
const V6 = /^[0-9a-f:.]+$/i;
const isIp = (v: string) => V4.test(v) || (v.includes(":") && V6.test(v) && (v.match(/:/g) ?? []).length <= 7);

/**
 * The client's address, for sign-in lockout, sign-up and opt-out limits, and the audit log.
 *
 * The browser controls the first X-Forwarded-For entry (Cloudflare appends to whatever arrives), so it is
 * never used: a forged value there would give an attacker a fresh rate-limit bucket on every request.
 * Order: CF-Connecting-IP (set by Cloudflare, can't be set by the browser), then the last X-Forwarded-For
 * entry (added by the nearest proxy), then X-Real-IP. Anything that isn't an IP address becomes "unknown".
 */
export function clientIp(h: Pick<Headers, "get">): string {
  const xff = (h.get("x-forwarded-for") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  const candidates = [h.get("cf-connecting-ip"), xff[xff.length - 1], h.get("x-real-ip")];
  for (const c of candidates) {
    const v = (c ?? "").trim();
    if (v && v.length <= 45 && isIp(v)) return v;
  }
  return "unknown";
}
