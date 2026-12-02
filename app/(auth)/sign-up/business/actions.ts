"use server";
import { cookies } from "next/headers";
import { completeSignup } from "@/modules/business/signup";
import { requestMeta } from "@/shared/security/request-context";
import { setPending } from "../../flow";
import { SIGNUP_COOKIE } from "../cookie";

export type OnboardResult =
  | { ok: true; name: string; invited: boolean }
  | { ok: false; step: 1 | 2 | 3; en?: string; ei?: string; es?: string; ee?: string; gone?: boolean };

export async function finishOnboarding(input: { business: string; industry: string; teamSize: string; inviteEmail: string | null }): Promise<OnboardResult> {
  const jar = await cookies();
  const token = jar.get(SIGNUP_COOKIE)?.value;
  if (!token) return { ok: false, step: 1, gone: true };
  const r = await completeSignup(token, {
    business: String(input.business ?? ""), industry: String(input.industry ?? ""), teamSize: String(input.teamSize ?? ""),
    inviteEmail: input.inviteEmail === null ? null : String(input.inviteEmail),
  }, await requestMeta());
  switch (r.status) {
    case "ok":
      jar.delete(SIGNUP_COOKIE);
      await setPending(r.pendingToken);
      return { ok: true, name: r.business, invited: r.invited };
    case "invalid": {
      const e = r.errors;
      return { ok: false, step: e.business || e.industry ? 1 : e.teamSize ? 2 : 3, en: e.business, ei: e.industry, es: e.teamSize, ee: e.inviteEmail };
    }
    default:
      jar.delete(SIGNUP_COOKIE);
      return { ok: false, step: 1, gone: true };
  }
}
