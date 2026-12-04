import "server-only";
import type { Queryable } from "@/shared/db/client";
import * as R from "./repo";

/**
 * Which lead a call was with, by phone number, for the calling integrations (RingCentral reports calls the rep dialled
 * from their own phone too). Runs in the caller's business transaction; returns ids only.
 */
export async function findLeadByPhone(q: Queryable, phoneE164: string, repUserId: string | null): Promise<{ leadId: string; ownerId: string } | null> {
  const t = (await q.query<{ t: string | null }>("select app.current_tenant() t")).rows[0]?.t;
  if (!t) return null;
  const l = await R.leadByPhone(q, t, phoneE164, repUserId);
  return l ? { leadId: l.id, ownerId: l.ownerId } : null;
}
