import { baseConfigSchema, PORTS, portSchema } from "@blackbox/shared";
import { z } from "zod";

// CRASHLAB_PORT rather than PORT: the root .env is shared and PORT would collide with api.
export const configSchema = baseConfigSchema.extend({
  CRASHLAB_PORT: portSchema.default(PORTS.crashlab),
  // The systemd unit's MemoryMax (512M) kills /leak first on the demo VM; this only stops it
  // on a machine without that limit, so running the demo on a laptop cannot exhaust its memory.
  CRASHLAB_LEAK_LIMIT_MB: z.coerce.number().int().min(20).max(8192).default(1024),
});

export type Config = z.infer<typeof configSchema>;
