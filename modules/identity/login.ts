import "server-only";
import { withAnonymous } from "@/shared/db/tenant";
import { checkLock, recordAttempt } from "@/shared/security/rate-limit";
import { decryptSecret, encryptSecret } from "@/shared/security/crypto";
import { hashPassword, verifyPassword } from "./passwords";
import { createSession, isLive, lookupToken, MFA_REQUIRED, revokeSession } from "./sessions";
import { newTotpSecret, otpauthUrl, verifyTotp } from "./totp";
import type { Role } from "./permissions";

export type SignInResult =
  | { status: "ok"; token: string; expiresAt: Date; role: Role }
  | { status: "mfa_required" | "mfa_setup_required"; pendingToken: string }
  | { status: "invalid" }
  | { status: "locked"; until: Date }
  | { status: "suspended" };

export type MfaResult =
  | { status: "ok"; token: string; expiresAt: Date; role: Role }
  | { status: "invalid_code" }
  | { status: "expired" }
  | { status: "locked"; until: Date };

type Meta = { ip: string; ua: string };

let dummyHash: Promise<string> | null = null;
/** Verify against a fixed hash when the email is unknown, so timing doesn't reveal which emails exist. */
function dummy() { return (dummyHash ??= hashPassword("not-a-real-password-" + Math.random())); }

type LoginRow = {
  id: string; tenant_id: string | null; role: Role; name: string; password_hash: string; mfa_enabled: boolean;
  status: string; tenant_status: string | null;
};

export async function signIn(input: { email: string; password: string; ip: string; ua: string }): Promise<SignInResult> {
  const email = input.email.trim().toLowerCase().slice(0, 320);
  const lock = await checkLock(email, input.ip);
  if (lock.locked) return { status: "locked", until: lock.until! };

  const r = await withAnonymous((q) => q.query<LoginRow>("select * from identity.login_lookup($1)", [email]));
  const u = r.rows[0];
  const ok = u ? await verifyPassword(u.password_hash, input.password) : (await verifyPassword(await dummy(), input.password), false);
  if (!u || !ok || u.status !== "active") {
    await recordAttempt(email, input.ip, false);
    return { status: "invalid" };
  }
  if (u.role !== "super_admin" && u.tenant_status !== "active") return { status: "suspended" };

  const meta = { ip: input.ip, userAgent: input.ua };
  if (u.mfa_enabled || MFA_REQUIRED.includes(u.role)) {
    const pending = await createSession(u.id, { ...meta, mfaPassed: false, pending: true });
    return { status: u.mfa_enabled ? "mfa_required" : "mfa_setup_required", pendingToken: pending.token };
  }
  return finish(u.id, u.role, email, meta);
}

async function finish(userId: string, role: Role, email: string, meta: { ip: string; userAgent: string }) {
  const s = await createSession(userId, { ...meta, mfaPassed: true });
  await recordAttempt(email, meta.ip, true);
  await withAnonymous((q) => q.query("select identity.mark_login($1)", [userId]));
  return { status: "ok" as const, token: s.token, expiresAt: s.expiresAt, role };
}

async function mfaState(userId: string) {
  const r = await withAnonymous((q) =>
    q.query<{ mfa_secret_enc: string | null; mfa_enabled: boolean; mfa_last_step: string }>(
      "select * from identity.mfa_state($1)", [userId]));
  return r.rows[0];
}

/** Starts (or restarts) enrolment for a user who doesn't have MFA on yet. */
export async function beginMfaEnrollment(userId: string, account = "MiroFish account") {
  const secret = newTotpSecret();
  const r = await withAnonymous((q) =>
    q.query<{ ok: boolean }>("select identity.set_mfa_secret($1, $2) ok", [userId, encryptSecret(secret)]));
  if (!r.rows[0].ok) throw new Error("MFA is already on for this account");
  return { secret, otpauthUrl: otpauthUrl(secret, account) };
}

/** Checks a code against the stored secret and spends its time step. Shared by enrolment and sign-in. */
async function checkCode(pendingToken: string, code: string, meta: Meta, wantEnabled: boolean): Promise<MfaResult> {
  const s = await lookupToken(pendingToken);
  if (!s || !isLive(s) || s.mfa_passed || s.user_status !== "active" || s.mfa_enabled !== wantEnabled) {
    return { status: "expired" };
  }
  const lock = await checkLock(s.email, meta.ip);
  if (lock.locked) return { status: "locked", until: lock.until! };

  const st = await mfaState(s.user_id);
  const step = st?.mfa_secret_enc
    ? verifyTotp(decryptSecret(st.mfa_secret_enc), code.replace(/\s+/g, ""), Date.now(), Number(st.mfa_last_step))
    : null;
  const spent = step !== null && (await withAnonymous((q) =>
    q.query<{ ok: boolean }>("select identity.use_mfa_step($1, $2) ok", [s.user_id, step]))).rows[0].ok;
  if (!spent) {
    await recordAttempt(s.email, meta.ip, false);
    return { status: "invalid_code" };
  }
  // New token after the second factor: the pending token can't be replayed (no session fixation).
  await revokeSession(pendingToken);
  return finish(s.user_id, s.role, s.email, { ip: meta.ip, userAgent: meta.ua });
}

/** Finishes enrolment with the first code from the authenticator app. */
export function confirmMfa(userId: string, pendingToken: string, code: string, meta: Meta = { ip: "unknown", ua: "" }) {
  return lookupToken(pendingToken).then((s) =>
    s && s.user_id === userId ? checkCode(pendingToken, code, meta, false) : ({ status: "expired" } as const));
}

export function completeMfa(pendingToken: string, code: string, meta: Meta): Promise<MfaResult> {
  return checkCode(pendingToken, code, meta, true);
}
