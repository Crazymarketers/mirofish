import { createHmac } from "node:crypto";

/** Signs a body the way the mock providers do: hex HMAC-SHA256 of "<unix seconds>.<body>". */
export function signed(body: unknown, secret: string, at = Math.floor(Date.now() / 1000)) {
  const raw = typeof body === "string" ? body : JSON.stringify(body);
  const sig = createHmac("sha256", secret).update(`${at}.${raw}`).digest("hex");
  return { raw, headers: new Headers({ "x-mock-signature": sig, "x-mock-timestamp": String(at), "content-type": "application/json" }) };
}
