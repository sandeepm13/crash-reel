import { randomBytes } from "node:crypto";

/** Connection strings of the per-run test servers started by vitest.global-setup.ts. */
export function testConnections(): { mongoUri: string; redisUrl: string } {
  const mongoUri = process.env.TEST_MONGODB_URI;
  const redisUrl = process.env.TEST_REDIS_URL;
  if (!mongoUri || !redisUrl) throw new Error("Test servers are not running; run tests through vitest.");
  return { mongoUri, redisUrl };
}

/** A name no other test file uses, for databases and Redis prefixes. */
export function uniqueName(label: string): string {
  return `${label}_${randomBytes(4).toString("hex")}`;
}
