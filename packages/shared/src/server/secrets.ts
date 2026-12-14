import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { z } from "zod";

const ALGORITHM = "aes-256-gcm";
const IV_BYTES = 12; // the size GCM is designed for
const TAG_BYTES = 16;
const VERSION = "v1";

/** ALERTS_ENCRYPTION_KEY: 32 random bytes, base64. Generate with `openssl rand -base64 32`. */
export const encryptionKeySchema = z
  .string()
  .refine((value) => Buffer.from(value, "base64").length === 32, {
    message: "must be 32 random bytes in base64 (generate one with: openssl rand -base64 32)",
  })
  .transform((value) => Buffer.from(value, "base64"));

/**
 * Encrypts a secret (a webhook URL) for storage. GCM also authenticates it: a tampered value
 * fails to decrypt instead of decrypting to garbage. Format: v1:<base64 iv|tag|ciphertext>.
 */
export function encryptSecret(plaintext: string, key: Buffer): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return `${VERSION}:${Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString("base64")}`;
}

export function decryptSecret(stored: string, key: Buffer): string {
  const [version, payload] = stored.split(":", 2);
  if (version !== VERSION || !payload) throw new Error("unknown secret format");
  const data = Buffer.from(payload, "base64");
  const decipher = createDecipheriv(ALGORITHM, key, data.subarray(0, IV_BYTES));
  decipher.setAuthTag(data.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
  return Buffer.concat([decipher.update(data.subarray(IV_BYTES + TAG_BYTES)), decipher.final()]).toString(
    "utf8",
  );
}
