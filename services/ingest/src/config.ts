import { baseConfigSchema, PORTS, portSchema } from "@blackbox/shared";
import { DEFAULT_REDIS_PREFIX } from "@blackbox/shared/server";
import { z } from "zod";

export const configSchema = baseConfigSchema.extend({
  INGEST_PORT: portSchema.default(PORTS.ingest),
  MONGODB_URI: z.url({ protocol: /^mongodb(\+srv)?$/ }),
  REDIS_URL: z.url({ protocol: /^rediss?$/ }),
  REDIS_PREFIX: z
    .string()
    .regex(/^[a-z0-9_-]+$/)
    .default(DEFAULT_REDIS_PREFIX),
  /** Per API key. One batch every 5 s is 12 a minute; the rest is room for retries. */
  INGEST_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().positive().default(30),
  /** Per client IP, against guessing enrollment tokens. */
  ENROLL_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().positive().default(10),
});

export type Config = z.infer<typeof configSchema>;
