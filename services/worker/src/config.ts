import { baseConfigSchema, PORTS, portSchema } from "@blackbox/shared";
import { z } from "zod";

export const configSchema = baseConfigSchema.extend({
  METRICS_PORT: portSchema.default(PORTS.workerMetrics),
  MONGODB_URI: z.url({ protocol: /^mongodb(\+srv)?$/ }),
  REDIS_URL: z.url({ protocol: /^rediss?$/ }),
});

export type Config = z.infer<typeof configSchema>;
