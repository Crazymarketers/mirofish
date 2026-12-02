"use server";
import { createFirstAdmin, type FirstAdminResult } from "@/modules/identity/first-admin";
import { requestMeta } from "@/shared/security/request-context";

export async function submitSetup(token: string, name: string, email: string, password: string): Promise<FirstAdminResult> {
  const r = await createFirstAdmin({ token, name, email, password }, await requestMeta());
  // Never send the new user's id back to the browser; it only needs to know it worked.
  return r.ok ? { ok: true, userId: "" } : r;
}
