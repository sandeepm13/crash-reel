import { baseConfigSchema, PORTS, portSchema } from "@blackbox/shared";
import { z } from "zod";

export const configSchema = baseConfigSchema.extend({
  INGEST_PORT: portSchema.default(PORTS.ingest),
  MONGODB_URI: z.url({ protocol: /^mongodb(\+srv)?$/ }),
  REDIS_URL: z.url({ protocol: /^rediss?$/ }),
});

export type Config = z.infer<typeof configSchema>;
