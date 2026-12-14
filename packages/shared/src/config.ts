import { z } from "zod";

export const baseConfigSchema = z.object({
  APP_NAME: z.string().default("Blackbox"),
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  LOG_LEVEL: z.enum(["trace", "debug", "info", "warn", "error", "fatal"]).default("info"),
  GIT_SHA: z.string().default("dev"),
});

/** Result type so callers decide how to exit; keeps this function unit-testable. */
export type ConfigResult<T> = { ok: true; config: T } | { ok: false; message: string };

export function parseConfig<S extends z.ZodTypeAny>(
  schema: S,
  env: Record<string, string | undefined>,
): ConfigResult<z.infer<S>> {
  const parsed = schema.safeParse(env);
  if (parsed.success) return { ok: true, config: parsed.data };
  const lines = parsed.error.issues.map((i) => `  - ${i.path.join(".")}: ${i.message}`);
  return { ok: false, message: `Invalid configuration:\n${lines.join("\n")}` };
}

/** Startup helper: prints one clear message and exits non-zero (fail fast). Never prints values. */
export function loadConfigOrExit<S extends z.ZodTypeAny>(schema: S): z.infer<S> {
  const result = parseConfig(schema, process.env);
  if (!result.ok) {
    console.error(result.message);
    process.exit(1);
  }
  return result.config;
}
