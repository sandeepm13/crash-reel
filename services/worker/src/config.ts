import { baseConfigSchema, PORTS, portSchema } from "@blackbox/shared";
import { DEFAULT_REDIS_PREFIX, encryptionKeySchema } from "@blackbox/shared/server";
import { z } from "zod";

const booleanFromString = z.enum(["true", "false"]).transform((v) => v === "true");

export const configSchema = baseConfigSchema
  .extend({
    METRICS_PORT: portSchema.default(PORTS.workerMetrics),
    MONGODB_URI: z.url({ protocol: /^mongodb(\+srv)?$/ }),
    REDIS_URL: z.url({ protocol: /^rediss?$/ }),
    REDIS_PREFIX: z
      .string()
      .regex(/^[a-z0-9_-]+$/)
      .default(DEFAULT_REDIS_PREFIX),
    /** Batches processed in parallel by one worker process. */
    WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(100).default(10),
    /** A server with no data for this long is marked offline. */
    OFFLINE_AFTER_SECONDS: z.coerce.number().int().min(15).default(60),

    /** Folder with the diagnosis rule YAML files. */
    RULES_DIR: z.string().min(1).optional(),

    /** mock: a fixed fake report (development, tests). real: ask Claude. */
    AI_MODE: z.enum(["mock", "real"]).default("mock"),
    AI_MODEL: z.string().min(1).default("claude-opus-5-5"),
    AI_EFFORT: z.enum(["low", "medium", "high", "xhigh", "max"]).default("medium"),
    AI_DAILY_LIMIT_PER_USER: z.coerce.number().int().min(0).default(20),
    AI_TIMEOUT_MS: z.coerce.number().int().min(1_000).max(120_000).default(30_000),

    /** 32 random bytes, base64 (openssl rand -base64 32). Same value in worker and api. */
    ALERTS_ENCRYPTION_KEY: encryptionKeySchema,
    ALERTS_PER_HOUR_PER_USER: z.coerce.number().int().min(1).default(10),
    /** Base URL for links to reports inside alerts. */
    PUBLIC_URL: z.url().default("http://localhost:3000"),

    /** Email alerts are off unless SMTP_HOST is set. */
    SMTP_HOST: z.string().min(1).optional(),
    SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(587),
    SMTP_SECURE: booleanFromString.default(false),
    SMTP_USER: z.string().min(1).optional(),
    SMTP_PASS: z.string().min(1).optional(),
    SMTP_FROM: z.string().min(3).default("Blackbox <alerts@localhost>"),
  })
  .refine((c) => !c.SMTP_USER === !c.SMTP_PASS, {
    message: "SMTP_USER and SMTP_PASS must be set together",
    path: ["SMTP_USER"],
  });

export type Config = z.infer<typeof configSchema>;
