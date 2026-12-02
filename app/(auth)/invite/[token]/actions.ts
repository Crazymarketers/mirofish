"use server";
import { acceptInvitation } from "@/modules/identity/invitations";
import { requestMeta } from "@/shared/security/request-context";

export type JoinResult = { ok: true } | { ok: false; en?: string; ep?: string; gone?: boolean; taken?: boolean };

export async function join(token: string, name: string, password: string): Promise<JoinResult> {
  const r = await acceptInvitation(String(token ?? ""), { name: String(name ?? ""), password: String(password ?? "").slice(0, 1024) }, await requestMeta());
  if (r.status === "ok") return { ok: true };
  if (r.status === "invalid") return { ok: false, en: r.errors.name, ep: r.errors.password };
  return { ok: false, gone: r.status === "gone", taken: r.status === "email_taken" };
}
