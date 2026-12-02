"use server";
import { codeStep, passwordStep, recoveryStep, type Step } from "../flow";
import { requestPasswordReset } from "@/modules/identity/password-reset";
import { okEmail } from "@/modules/identity/signup";

export type { Step } from "../flow";

export async function submitPassword(email: string, password: string): Promise<Step> {
  return passwordStep("business", email, password, (em) => (okEmail(em) ? undefined : "Enter an email like name@business.com."));
}
export async function submitCode(code: string, enrolling: boolean): Promise<Step> { return codeStep(code, enrolling); }
export async function submitRecovery(code: string): Promise<Step> { return recoveryStep(code); }

/** Always answers the same way, whether or not the email has an account. */
export async function forgotPassword(email: string): Promise<{ ok: boolean }> {
  if (!okEmail(String(email ?? ""))) return { ok: false };
  await requestPasswordReset(String(email));
  return { ok: true };
}
