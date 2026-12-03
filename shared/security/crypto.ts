import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

function mfaKey(): Buffer {
  const k = process.env.MFA_ENCRYPTION_KEY;
  if (!k) throw new Error("MFA_ENCRYPTION_KEY is not set");
  const key = Buffer.from(k, "base64");
  if (key.length !== 32) throw new Error("MFA_ENCRYPTION_KEY must be 32 bytes, base64");
  return key;
}

function vaultKey(): Buffer {
  const k = process.env.VAULT_ENCRYPTION_KEY;
  if (!k) throw new Error("VAULT_ENCRYPTION_KEY is not set");
  const key = Buffer.from(k, "base64");
  if (key.length !== 32) throw new Error("VAULT_ENCRYPTION_KEY must be 32 bytes, base64");
  return key;
}

function connectionsKey(): Buffer {
  const k = process.env.CONNECTIONS_ENCRYPTION_KEY;
  if (!k) throw new Error("CONNECTIONS_ENCRYPTION_KEY is not set");
  const key = Buffer.from(k, "base64");
  if (key.length !== 32) throw new Error("CONNECTIONS_ENCRYPTION_KEY must be 32 bytes, base64");
  return key;
}

/**
 * AES-256-GCM. Output: v1.<iv>.<ciphertext>.<tag>, base64url parts. `aad` binds the ciphertext to where it is stored
 * (e.g. business + provider), so a value copied anywhere else fails to decrypt.
 */
export function encryptSecret(plain: string, key: Buffer = mfaKey(), aad?: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key, iv);
  if (aad) c.setAAD(Buffer.from(aad, "utf8"));
  const ct = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return ["v1", iv.toString("base64url"), ct.toString("base64url"), c.getAuthTag().toString("base64url")].join(".");
}

export function decryptSecret(enc: string, key: Buffer = mfaKey(), aad?: string): string {
  const [v, iv, ct, tag] = enc.split(".");
  if (v !== "v1" || !iv || !ct || !tag) throw new Error("Unrecognised secret format");
  const d = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64url"));
  if (aad) d.setAAD(Buffer.from(aad, "utf8"));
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

/** Provider API keys use their own key, so a leaked MFA key never opens the vault and the reverse. */
export const encryptVault = (plain: string) => encryptSecret(plain, vaultKey());
export const decryptVault = (enc: string) => decryptSecret(enc, vaultKey());
/** Businesses' own account tokens (OAuth) use a third key, bound by `aad` to the business and provider they belong to. */
export const encryptConnection = (plain: string, aad: string) => encryptSecret(plain, connectionsKey(), aad);
export const decryptConnection = (enc: string, aad: string) => decryptSecret(enc, connectionsKey(), aad);
