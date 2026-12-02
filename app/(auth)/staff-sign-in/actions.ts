"use server";
import { cookies } from "next/headers";
import QRCode from "qrcode";
import { z } from "zod";
import { signIn, completeMfa, confirmMfa, beginMfaEnrollment, useRecoveryCode as redeemRecoveryCode, type MfaResult } from "@/modules/identity/login";
import { lookupToken, SESSION } from "@/modules/identity/sessions";
import { requestMeta, setSessionCookie } from "@/shared/security/request-context";
import { whenWithTime, time } from "@/shared/format";

const PENDING = "__Host-mf_pending";
const STAFF_DOMAIN = process.env.STAFF_EMAIL_DOMAIN ?? "platform.example";

export type Step =
  | { step: "pw"; e1?: string; e2?: string }
  | { step: "code"; e3?: string }
  | { step: "setup"; qr: string; secret: string; e3?: string }
  | { step: "rec"; e3?: string }
  | { step: "lock"; lockT: string }
  | { step: "done"; last: string; recoveryCodes?: string[] };

async function setPending(token: string) {
  (await cookies()).set(PENDING, token, { httpOnly: true, secure: true, sameSite: "strict", path: "/", maxAge: SESSION.pendingMinutes * 60 });
}
async function pending() { return (await cookies()).get(PENDING)?.value; }
async function clearPending() { (await cookies()).delete(PENDING); }

export async function submitPassword(email: string, password: string): Promise<Step> {
  const em = z.string().trim().max(320).parse(email);
  const re = new RegExp(`^[^\\s@]+@${STAFF_DOMAIN.replace(/\./g, "\\.")}$`, "i");
  const e1 = re.test(em) ? undefined : `Enter an email like name@${STAFF_DOMAIN}.`;
  const e2 = password ? undefined : "Enter your password.";
  if (e1 || e2) return { step: "pw", e1, e2 };
  const meta = await requestMeta();
  const r = await signIn({ email: em, password: String(password).slice(0, 1024), ip: meta.ip, ua: meta.userAgent });
  switch (r.status) {
    case "invalid": return { step: "pw", e2: "That email and password don’t match. Check them and try again." };
    case "locked": return { step: "pw", e2: `Sign-in is paused until ${time(r.until)} after several attempts. Try again then.` };
    case "suspended": return { step: "pw", e2: "This account’s business is suspended. Contact your administrator." };
    case "ok": await setSessionCookie(r.token, r.expiresAt); return { step: "done", last: lastText(r.previousLogin) };
    case "mfa_required": await setPending(r.pendingToken); return { step: "code" };
    case "mfa_setup_required": {
      await setPending(r.pendingToken);
      const s = await lookupToken(r.pendingToken);
      const { secret, otpauthUrl } = await beginMfaEnrollment(s!.user_id, s!.email);
      return { step: "setup", secret, qr: await QRCode.toString(otpauthUrl, { type: "svg", margin: 0, color: { dark: "#111111", light: "#ffffff" } }) };
    }
  }
}

function lastText(d: Date | null) { return d ? `Last sign-in: ${whenWithTime(d).replace(/^Today/, "today")}.` : "This is your first sign-in."; }

async function afterCode(r: MfaResult, from: "code" | "setup" | "rec"): Promise<Step> {
  switch (r.status) {
    case "ok":
      await clearPending();
      await setSessionCookie(r.token, r.expiresAt);
      return { step: "done", last: lastText(r.previousLogin), recoveryCodes: r.recoveryCodes };
    case "locked": await clearPending(); return { step: "lock", lockT: time(r.until) };
    case "expired": await clearPending(); return { step: "pw", e2: "That took too long, so we stopped for safety. Sign in again." };
    case "invalid_code": {
      const left = r.triesLeft ?? 0;
      const e3 = from === "rec"
        ? `That recovery code didn’t work. ${left} ${left === 1 ? "try" : "tries"} left.`
        : `That code didn’t match. Check the app and try again; ${left} ${left === 1 ? "try" : "tries"} left.`;
      return from === "setup" ? { step: "code", e3 } : { step: from, e3 };
    }
  }
}

export async function submitCode(code: string, enrolling: boolean): Promise<Step> {
  const c = String(code).replace(/\D/g, "");
  if (c.length !== 6) return enrolling ? { step: "code", e3: "Enter all 6 digits from your app." } : { step: "code", e3: "Enter all 6 digits from your app." };
  const token = await pending();
  if (!token) return { step: "pw", e2: "That took too long, so we stopped for safety. Sign in again." };
  const meta = await requestMeta();
  const m = { ip: meta.ip, ua: meta.userAgent };
  if (enrolling) {
    const s = await lookupToken(token);
    if (!s) return { step: "pw", e2: "That took too long, so we stopped for safety. Sign in again." };
    return afterCode(await confirmMfa(s.user_id, token, c, m), "setup");
  }
  return afterCode(await completeMfa(token, c, m), "code");
}

export async function submitRecovery(code: string): Promise<Step> {
  if (!/^[a-z0-9]{4}-?[a-z0-9]{4}$/i.test(String(code).trim())) return { step: "rec", e3: "Enter 8 letters or numbers, like 4f7k-92mq." };
  const token = await pending();
  if (!token) return { step: "pw", e2: "That took too long, so we stopped for safety. Sign in again." };
  const meta = await requestMeta();
  return afterCode(await redeemRecoveryCode(token, code, { ip: meta.ip, ua: meta.userAgent }), "rec");
}
