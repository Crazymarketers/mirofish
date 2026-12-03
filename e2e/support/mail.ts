import { readFileSync } from "node:fs";
import { expect } from "@playwright/test";
import { E2E } from "./env";

type Mail = { to: string; subject: string; text: string; at: string };

function all(): Mail[] {
  return readFileSync(E2E.outbox, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as Mail);
}

/** The newest email to this address whose text matches, waiting for the app to send it. */
export async function waitForMail(to: string, match: RegExp, timeout = 15_000): Promise<Mail> {
  let found: Mail | undefined;
  await expect.poll(() => {
    found = all().reverse().find((m) => m.to.toLowerCase() === to.toLowerCase() && match.test(m.text));
    return !!found;
  }, { timeout, message: `no email to ${to} matching ${match}` }).toBe(true);
  return found!;
}

export function mailTo(to: string): Mail[] {
  return all().filter((m) => m.to.toLowerCase() === to.toLowerCase());
}

/** The path of the invitation link in an invitation email, like /invite/abc… */
export async function invitePath(to: string): Promise<string> {
  const m = await waitForMail(to, /\/invite\//);
  return new URL(m.text.match(/https?:\/\/\S+\/invite\/[A-Za-z0-9_-]+/)![0]).pathname;
}

export async function signupCode(to: string): Promise<string> {
  const m = await waitForMail(to, /\b\d{6}\b/);
  return m.text.match(/\b(\d{6})\b/)![1];
}
