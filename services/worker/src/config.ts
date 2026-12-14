import { baseConfigSchema, PORTS, portSchema } from "@blackbox/shared";
import { DEFAULT_REDIS_PREFIX } from "@blackbox/shared/server";
import { z } from "zod";

export const configSchema = baseConfigSchema.extend({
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
});

export type Config = z.infer<typeof configSchema>;
