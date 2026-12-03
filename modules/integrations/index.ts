import "server-only";

/**
 * The integrations module's public face. Feature code imports from here only; it never touches an adapter, the
 * registry, tokens or the job runtime. Nothing exported here returns a provider name, key or token to a business.
 */
export { eraseSubjects } from "./store";
export { receiveWebhook, linkExternal, setupWebhook, setWebhookSecret, type WebhookResult } from "./webhooks";
