import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

/** SHA-256 as hex. Used for API keys and enrollment tokens: they are random and long, so a fast
 * hash is enough (unlike passwords) and it lets us look a key up by its hash. */
export function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

/** Constant-time comparison of two hex digests, so timing never reveals how much matched. */
export function hexDigestsEqual(a: string, b: string): boolean {
  const left = Buffer.from(a, "hex");
  const right = Buffer.from(b, "hex");
  return left.length === right.length && left.length > 0 && timingSafeEqual(left, right);
}

/** The agent's permanent API key: "bb_" + 32 random bytes, base64url. Shown once, stored hashed. */
export function newApiKey(): string {
  return `bb_${randomBytes(32).toString("base64url")}`;
}

/** One-time enrollment token: 32 random bytes, base64url. */
export function newEnrollToken(): string {
  return randomBytes(32).toString("base64url");
}

export const API_KEY_PATTERN = /^bb_[A-Za-z0-9_-]{20,100}$/;
