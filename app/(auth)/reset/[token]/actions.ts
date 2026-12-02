"use server";
import { completePasswordReset } from "@/modules/identity/password-reset";
import { requestMeta } from "@/shared/security/request-context";

export async function setNewPassword(token: string, password: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const r = await completePasswordReset(String(token ?? ""), String(password ?? "").slice(0, 1024), await requestMeta());
  if (r.status === "ok") return { ok: true };
  return { ok: false, error: r.status === "invalid" ? r.error : "This link has expired or was already used. Ask for a new one from the sign-in page." };
}
