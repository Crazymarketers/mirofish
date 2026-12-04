/**
 * Per-person accounts (a rep's own RingCentral): each provider that has them registers the handler for its verified
 * webhook events here. Kept in its own file with no imports so registration never depends on module load order.
 */
export type UserWebhookTarget = { connectionId: string; tenantId: string; userId: string; externalUserId: string | null };
export type UserEventHandler = (target: UserWebhookTarget, raw: string) => Promise<"published" | "ignored" | "duplicate" | "processed" | "validated" | undefined>;
const handlers = new Map<string, UserEventHandler>();
export function registerUserWebhookHandler(providerKey: string, h: UserEventHandler) { handlers.set(providerKey, h); }
export const userWebhookHandler = (providerKey: string) => handlers.get(providerKey);
