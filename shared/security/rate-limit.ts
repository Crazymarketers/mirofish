import { withAnonymous } from "@/shared/db/tenant";

export const LOCK = { maxPerEmail: 5, maxPerIp: 20, windowMinutes: 15, lockMinutes: 15 } as const;

/** Lockout check backed by identity.login_attempts (shared across all app instances). */
export async function checkLock(email: string, ip: string): Promise<{ locked: boolean; until?: Date }> {
  const since = new Date(Date.now() - LOCK.windowMinutes * 60_000);
  const r = await withAnonymous((q) =>
    q.query<{ by_email: number; by_ip: number; last_failure: Date | null }>(
      "select * from identity.recent_failures($1, $2, $3)",
      [email, ip, since],
    ),
  );
  const { by_email, by_ip, last_failure } = r.rows[0];
  if (by_email >= LOCK.maxPerEmail || by_ip >= LOCK.maxPerIp) {
    const from = last_failure ? new Date(last_failure) : new Date();
    return { locked: true, until: new Date(from.getTime() + LOCK.lockMinutes * 60_000) };
  }
  return { locked: false };
}

export async function recordAttempt(email: string, ip: string, success: boolean) {
  await withAnonymous((q) => q.query("select identity.record_login_attempt($1, $2, $3)", [email, ip, success]));
}
