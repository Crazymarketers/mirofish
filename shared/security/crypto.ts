import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

function mfaKey(): Buffer {
  const k = process.env.MFA_ENCRYPTION_KEY;
  if (!k) throw new Error("MFA_ENCRYPTION_KEY is not set");
  const key = Buffer.from(k, "base64");
  if (key.length !== 32) throw new Error("MFA_ENCRYPTION_KEY must be 32 bytes, base64");
  return key;
}

/** AES-256-GCM. Output: v1.<iv>.<ciphertext>.<tag>, base64url parts. */
export function encryptSecret(plain: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", mfaKey(), iv);
  const ct = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return ["v1", iv.toString("base64url"), ct.toString("base64url"), c.getAuthTag().toString("base64url")].join(".");
}

export function decryptSecret(enc: string): string {
  const [v, iv, ct, tag] = enc.split(".");
  if (v !== "v1" || !iv || !ct || !tag) throw new Error("Unrecognised secret format");
  const d = createDecipheriv("aes-256-gcm", mfaKey(), Buffer.from(iv, "base64url"));
  d.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([d.update(Buffer.from(ct, "base64url")), d.final()]).toString("utf8");
}

/** 256-bit random token for cookies and invitations. Only its hash is stored. */
export function newToken(): string {
  return randomBytes(32).toString("base64url");
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}
