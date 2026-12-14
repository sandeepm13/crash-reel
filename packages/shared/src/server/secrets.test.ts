import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { redactText } from "./redact.js";
import { decryptSecret, encryptSecret, encryptionKeySchema } from "./secrets.js";

describe("encryptSecret", () => {
  const key = randomBytes(32);
  const url = "https://discord.com/api/webhooks/1234/abcDEF";

  it("round-trips and never stores the plaintext", () => {
    const stored = encryptSecret(url, key);
    expect(stored.startsWith("v1:")).toBe(true);
    expect(stored).not.toContain("discord");
    expect(decryptSecret(stored, key)).toBe(url);
    expect(encryptSecret(url, key)).not.toBe(stored); // random IV each time
  });

  it("refuses a tampered value or the wrong key", () => {
    const stored = encryptSecret(url, key);
    const bytes = Buffer.from(stored.slice(3), "base64");
    bytes[bytes.length - 1]! ^= 1;
    expect(() => decryptSecret(`v1:${bytes.toString("base64")}`, key)).toThrow();
    expect(() => decryptSecret(stored, randomBytes(32))).toThrow();
  });

  it("validates the configured key", () => {
    expect(encryptionKeySchema.safeParse(randomBytes(32).toString("base64")).success).toBe(true);
    expect(encryptionKeySchema.safeParse("too-short").success).toBe(false);
  });
});

describe("redactText", () => {
  it.each([
    ["DATABASE_URL=postgres://app:S3cret@db:5432/app", "S3cret"],
    ["Authorization: Bearer abcdefghijklmnop", "abcdefghijklmnop"],
    ['{"password":"hunter2"}', "hunter2"],
    ["key sk-ant-api03-abcdefghijklmnopqrstuvwxyz", "sk-ant-api03"],
  ])("masks %s", (text, secret) => {
    expect(redactText(text)).not.toContain(secret);
  });

  it("leaves ordinary evidence alone", () => {
    const line = "Out of memory: Killed process 4121 (node) total-vm:1845220kB";
    expect(redactText(line)).toBe(line);
  });
});
