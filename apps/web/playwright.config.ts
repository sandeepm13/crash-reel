import { defineConfig } from "@playwright/test";

// Tests mock the api in the browser, so only the web app has to run. Edge is used because it is
// already on Windows; set PW_CHANNEL=chrome (or unset it for bundled Chromium) elsewhere.
export default defineConfig({
  testDir: "./e2e",
  timeout: 30_000,
  use: {
    baseURL: "http://localhost:3100",
    channel: process.env.PW_CHANNEL ?? "msedge",
  },
  webServer: {
    command: "npx next dev --port 3100",
    url: "http://localhost:3100/login",
    reuseExistingServer: true,
    timeout: 120_000,
  },
});
