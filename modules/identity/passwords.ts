import { hash, verify } from "@node-rs/argon2";
import { createHash } from "node:crypto";

// OWASP Password Storage Cheat Sheet minimum for Argon2id: m=19 MiB, t=2, p=1.
const OPTS = { algorithm: 2 /* Argon2id */, memoryCost: 19456, timeCost: 2, parallelism: 1 } as const;

export function hashPassword(password: string): Promise<string> {
  return hash(password, OPTS);
}

export async function verifyPassword(stored: string, password: string): Promise<boolean> {
  try {
    return await verify(stored, password);
  } catch {
    return false;
  }
}

/** Have I Been Pwned range API (k-anonymity): only the first 5 hex chars of the SHA-1 leave the server. */
export async function hibpBreached(password: string): Promise<boolean> {
  const sha1 = createHash("sha1").update(password).digest("hex").toUpperCase();
  const res = await fetch(`https://api.pwnedpasswords.com/range/${sha1.slice(0, 5)}`, {
    headers: { "Add-Padding": "true", "User-Agent": "mirofish-password-check" },
    signal: AbortSignal.timeout(3000),
  });
  if (!res.ok) throw new Error(`HIBP ${res.status}`);
  const suffix = sha1.slice(5);
  return (await res.text()).split("\n").some((line) => {
    const [s, count] = line.trim().split(":");
    return s === suffix && Number(count) > 0;
  });
}

export const MIN_PASSWORD_LENGTH = 12;

/** Returns the problems with a new password; an empty list means it's fine. */
export async function validateNewPassword(
  password: string,
  opts: { breachCheck?: (pw: string) => Promise<boolean> } = {},
): Promise<string[]> {
  const errors: string[] = [];
  if (password.length < MIN_PASSWORD_LENGTH) errors.push(`Use at least ${MIN_PASSWORD_LENGTH} characters`);
  if (password.length > 256) errors.push("Use 256 characters or fewer");
  if (errors.length) return errors;
  const check = opts.breachCheck ?? (process.env.BREACHED_PASSWORD_CHECK === "false" ? async () => false : hibpBreached);
  try {
    if (await check(password)) errors.push("This password has appeared in a data breach. Choose another.");
  } catch (e) {
    // Fail open so an outage doesn't block sign-up; the gap is logged for monitoring.
    console.warn("[passwords] breach check unavailable:", (e as Error).message);
  }
  return errors;
}
