import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "tests",
  testMatch: "**/*.spec.ts",
  workers: 1,
  use: {
    baseURL: "http://127.0.0.1:" + (process.env.TEST_PORT || 18120) + "",
    launchOptions: {
      executablePath: process.env.CHROMIUM_PATH || "/usr/bin/chromium",
    },
  },
  webServer: {
    command:
      "DATA_DIR=$(mktemp -d) PORT=" +
      (process.env.TEST_PORT || 18120) +
      " HOST=127.0.0.1 node apps/server/dist/index.js",
    url: "http://127.0.0.1:" + (process.env.TEST_PORT || 18120) + "/api/health",
    reuseExistingServer: false,
  },
});
