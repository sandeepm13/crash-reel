import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const serviceDir = fileURLToPath(new URL("..", import.meta.url));

describe("api startup", () => {
  it("prints a clear message and exits 1 when a required variable is missing", () => {
    const env: NodeJS.ProcessEnv = { ...process.env, REDIS_URL: "redis://localhost:6379" };
    delete env.MONGODB_URI;
    const result = spawnSync(
      process.execPath,
      ["--import", "tsx", "--conditions=blackbox-source", "src/main.ts"],
      { cwd: serviceDir, env, encoding: "utf8", timeout: 30_000 },
    );
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("[api] Invalid configuration:");
    expect(result.stderr).toContain("MONGODB_URI: is required but not set");
  });
});
