import { z } from "zod";

/** Settings every service shares. Each service extends this with its own. */
export const baseConfigSchema = z.object({
  APP_NAME: z.string().min(1).default("Blackbox"),
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  LOG_LEVEL: z.enum(["trace", "debug", "info", "warn", "error", "fatal", "silent"]).default("info"),
  GIT_SHA: z.string().min(1).default("dev"),
});

export const portSchema = z.coerce.number().int().min(1).max(65_535);

/** Result type so callers decide how to exit; keeps this function unit-testable. */
export type ConfigResult<T> = { ok: true; config: T } | { ok: false; message: string };

export function parseConfig<S extends z.ZodType>(
  schema: S,
  env: Record<string, string | undefined>,
): ConfigResult<z.infer<S>> {
  const parsed = schema.safeParse(env);
  if (parsed.success) return { ok: true, config: parsed.data };
  // Name the variable and the problem, never the value: values may be secrets.
  const lines = parsed.error.issues.map((issue) => {
    const key = issue.path.join(".");
    const missing = issue.code === "invalid_type" && env[key] === undefined;
    return `  - ${key}: ${missing ? "is required but not set" : issue.message}`;
  });
  return { ok: false, message: `Invalid configuration:\n${lines.join("\n")}` };
}

/** Startup helper: prints one clear message and exits with code 1 (fail fast). */
export function loadConfigOrExit<S extends z.ZodType>(schema: S, service: string): z.infer<S> {
  const result = parseConfig(schema, process.env);
  if (!result.ok) {
    console.error(`[${service}] ${result.message}`);
    process.exit(1);
  }
  return result.config;
}
