import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./tests",
  testMatch: "**/*.pw.ts",
  projects: [{ name: "chromium" }, { name: "orders-only", testMatch: "**/orders.pw.ts" }],
  metadata: {
    appName: "fixture",
    uiTestkit: { specs: { router: "next", shared: ["next.config.*"] } },
  },
});
