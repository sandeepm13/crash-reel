import { defineConfig } from "@playwright/test";

// The real stack, no mocks: api, ingest, worker and web, all started as local processes against a
// throwaway database (blackbox_e2e). MongoDB and Redis must be running (npm run deps).
const WEB = "http://localhost:3100";
const env = {
  NODE_ENV: "test",
  MONGODB_URI: "mongodb://localhost:27017/blackbox_e2e",
  REDIS_URL: "redis://localhost:6379/5",
  REDIS_PREFIX: "bbe2e",
  PUBLIC_URL: WEB,
  API_PORT: "4010",
  INGEST_PORT: "4110",
  METRICS_PORT: "9474",
  API_ORIGIN: "http://localhost:4010",
  NEXT_PUBLIC_API_URL: "http://localhost:4010",
  AI_MODE: "mock",
  BCRYPT_COST: "4",
  LOG_LEVEL: "warn",
  OFFLINE_AFTER_SECONDS: "60",
};
const server = (command: string, port: number, path = "/healthz") => ({
  command,
  url: `http://localhost:${port}${path}`,
  env,
  reuseExistingServer: false,
  timeout: 120_000,
});

export default defineConfig({
  testDir: "./e2e-full",
  timeout: 180_000,
  workers: 1,
  use: { baseURL: WEB, channel: process.env.PW_CHANNEL ?? "msedge" },
  webServer: [
    server("npm run dev -w @blackbox/api", 4010),
    server("npm run dev -w @blackbox/ingest", 4110),
    { ...server("npm run dev -w @blackbox/worker", 9474), url: "http://localhost:9474/healthz" },
    { ...server("npx next dev --port 3100", 3100, "/login"), url: `${WEB}/login` },
  ],
});
