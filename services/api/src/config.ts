import { baseConfigSchema, PORTS, portSchema } from "@blackbox/shared";
import { DEFAULT_REDIS_PREFIX, encryptionKeySchema } from "@blackbox/shared/server";
import { z } from "zod";

export const configSchema = baseConfigSchema.extend({
  API_PORT: portSchema.default(PORTS.api),
  MONGODB_URI: z.url({ protocol: /^mongodb(\+srv)?$/ }),
  REDIS_URL: z.url({ protocol: /^rediss?$/ }),
  REDIS_PREFIX: z
    .string()
    .regex(/^[a-z0-9_-]+$/)
    .default(DEFAULT_REDIS_PREFIX),
  /** Signs the session cookie. Anyone with this value can log in as anyone. */
  JWT_SECRET: z
    .string()
    .min(32, "must be at least 32 characters (generate one with: openssl rand -base64 48)"),
  /**
   * Where users open the dashboard. Used in the install command, to check the Origin header on
   * changes and for CORS. Cookies are marked Secure when it starts with https.
   */
  PUBLIC_URL: z.url({ protocol: /^https?$/ }),
  /** Same value as the worker's: webhook URLs are encrypted with it here and decrypted there. */
  ALERTS_ENCRYPTION_KEY: encryptionKeySchema,
  /** The task asks for cost 12. Lower it only in tests, where hashing 12 rounds is just slow. */
  BCRYPT_COST: z.coerce.number().int().min(4).max(15).default(12),
  LOGIN_MAX_ATTEMPTS: z.coerce.number().int().positive().default(5),
  /** Signups per client IP per hour. */
  SIGNUP_MAX_PER_HOUR: z.coerce.number().int().positive().default(10),
});

export type Config = z.infer<typeof configSchema>;
