import { baseConfigSchema, PORTS, portSchema } from "@blackbox/shared";
import type { z } from "zod";

// CRASHLAB_PORT rather than PORT: the root .env is shared and PORT would collide with api.
export const configSchema = baseConfigSchema.extend({
  CRASHLAB_PORT: portSchema.default(PORTS.crashlab),
});

export type Config = z.infer<typeof configSchema>;
