import "server-only";

/**
 * Outgoing email behind one small port, so a real provider can plug in at go-live without touching
 * callers. Until one is configured, development and tests keep messages in memory and print a short
 * line to the server log; production refuses to pretend an email was sent.
 */
export type Mail = { to: string; subject: string; text: string };
export type MailTransport = (m: Mail) => Promise<void>;

const sent: Mail[] = [];
let transport: MailTransport | null = null;

/** Go-live: register the provider adapter here (see docs/integration-rulebook.md). */
export function setMailTransport(t: MailTransport | null) { transport = t; }

/** Whether sendMail can deliver: a provider is registered, or this isn't production (kept in memory). */
export function mailConfigured(): boolean { return transport !== null || process.env.NODE_ENV !== "production"; }

export class MailNotConfiguredError extends Error {
  constructor() { super("Email sending isn't set up yet"); }
}

export async function sendMail(m: Mail): Promise<void> {
  if (transport) return transport(m);
  if (process.env.NODE_ENV === "production") throw new MailNotConfiguredError();
  sent.push(m);
  if (sent.length > 200) sent.shift();
  // End-to-end tests run the app in its own process, so they read messages from a file instead.
  const outbox = process.env.MAIL_OUTBOX_FILE;
  if (outbox) {
    const { appendFile } = await import("node:fs/promises");
    await appendFile(outbox, JSON.stringify({ ...m, at: new Date().toISOString() }) + "\n", { mode: 0o600 });
  }
  // The body can hold a sign-in code or link, so it's only printed outside production.
  if (process.env.NODE_ENV !== "test") console.info(`[mail] to=${m.to} subject="${m.subject}"\n${m.text}`);
}

/** Messages kept by the development transport, newest last. For tests and local runs only. */
export function sentMail(): readonly Mail[] { return sent; }
export function lastMailTo(to: string): Mail | undefined { return [...sent].reverse().find((m) => m.to.toLowerCase() === to.toLowerCase()); }
