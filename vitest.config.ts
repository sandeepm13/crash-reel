import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const shared = (p: string) => fileURLToPath(new URL(`./packages/shared/src/${p}`, import.meta.url));

export default defineConfig({
  resolve: {
    // Tests read the shared package from source, so no build step is needed before `npm test`.
    alias: [
      { find: /^@blackbox\/shared$/, replacement: shared("index.ts") },
      { find: /^@blackbox\/shared\/server$/, replacement: shared("server/index.ts") },
      { find: /^@blackbox\/shared\/testing$/, replacement: shared("testing/index.ts") },
    ],
  },
  test: {
    globalSetup: ["./vitest.global-setup.ts"],
    include: [
      "packages/*/src/**/*.test.ts",
      "services/*/src/**/*.test.ts",
      "services/*/test/**/*.test.ts",
      "demo/*/src/**/*.test.ts",
      "apps/web/src/**/*.test.ts",
    ],
    exclude: ["**/node_modules/**", "**/dist/**"],
    testTimeout: 15_000,
    hookTimeout: 60_000,
  },
});
