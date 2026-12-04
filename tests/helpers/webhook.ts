import { createHmac } from "node:crypto";

/** Signs a body the way the mock providers do: hex HMAC-SHA256 of "<unix seconds>.<body>". */
export function signed(body: unknown, secret: string, at = Math.floor(Date.now() / 1000)) {
  const raw = typeof body === "string" ? body : JSON.stringify(body);
  const sig = createHmac("sha256", secret).update(`${at}.${raw}`).digest("hex");
  return { raw, headers: new Headers({ "x-mock-signature": sig, "x-mock-timestamp": String(at), "content-type": "application/json" }) };
}

/** Resend (Svix) signing for tests: base64 HMAC-SHA256 of "<id>.<unix seconds>.<body>" with the secret's bytes. */
const RESEND_SECRET_BYTES = Buffer.alloc(24, 5);
export const RESEND_SECRET = "whsec_" + RESEND_SECRET_BYTES.toString("base64");
export function svix(body: unknown, opts: { id?: string; at?: number; secret?: Buffer } = {}) {
  const raw = typeof body === "string" ? body : JSON.stringify(body);
  const id = opts.id ?? "msg_" + Math.random().toString(36).slice(2);
  const at = opts.at ?? Math.floor(Date.now() / 1000);
  const sig = createHmac("sha256", opts.secret ?? RESEND_SECRET_BYTES).update(`${id}.${at}.${raw}`).digest("base64");
  return { raw, headers: new Headers({ "svix-id": id, "svix-timestamp": String(at), "svix-signature": `v1,${sig}`, "content-type": "application/json" }) };
}
