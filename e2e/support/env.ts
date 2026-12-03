/**
 * Settings for the end-to-end run. Everything is local: a throwaway database on the developer's (or CI's)
 * Postgres and `next dev` on its own port. Never point these tests at a shared or production database.
 */
import path from "node:path";

const SU = process.env.TEST_SUPERUSER_URL ?? "postgres://postgres@localhost:54329/postgres";
const host = new URL(SU).host;

export const E2E = {
  port: Number(process.env.E2E_PORT ?? 3100),
  superuserUrl: SU,
  database: "proveandlaunch_e2e",
  // Same local-only role passwords as the vitest setup, so the two runs never fight over them.
  ownerPassword: "owner-test-pw",
  appPassword: "app-test-pw",
  outbox: path.resolve(process.cwd(), "test-results/e2e-mail.jsonl"),
  setupToken: "e2e-setup-token-0123456789abcdefghijklmnop",
  staffDomain: "platform.example",
  contextKey: Buffer.alloc(32, 9).toString("base64"),
};

export const baseURL = `http://localhost:${E2E.port}`;
export const ownerUrl = `postgres://proveandlaunch_owner:${E2E.ownerPassword}@${host}/${E2E.database}`;
export const appUrl = `postgres://proveandlaunch_app:${E2E.appPassword}@${host}/${E2E.database}`;

/** The app's environment for the run. Test-only keys; no real provider, Stripe or AI keys. */
export function serverEnv(): Record<string, string> {
  return {
    DATABASE_URL: appUrl,
    MIGRATION_DATABASE_URL: ownerUrl,
    MFA_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"),
    VAULT_ENCRYPTION_KEY: Buffer.alloc(32, 5).toString("base64"),
    CONTEXT_SIGNING_KEY: E2E.contextKey,
    BREACHED_PASSWORD_CHECK: "false",
    SETUP_TOKEN: E2E.setupToken,
    STAFF_EMAIL_DOMAIN: E2E.staffDomain,
    APP_URL: baseURL,
    APP_ENV: "e2e",
    APOLLO_ADAPTER: "off",
    AI_ADAPTER: "mock",
    STRIPE_SECRET_KEY: "",
    STRIPE_WEBHOOK_SECRET: "",
    JOBS_SECRET: "",
    MAIL_OUTBOX_FILE: E2E.outbox,
    NEXT_TELEMETRY_DISABLED: "1",
  };
}
