import { afterEach, describe, expect, it } from "vitest";
import { defineUITestConfig } from "../src/config.js";

const originalCI = process.env.CI;

afterEach(() => {
  if (originalCI === undefined) delete process.env.CI;
  else process.env.CI = originalCI;
});

describe("defineUITestConfig", () => {
  it("uses fast local defaults", () => {
    delete process.env.CI;
    const config = defineUITestConfig({ appName: "demo" });
    expect(config).toMatchObject({
      testDir: "./tests/e2e",
      retries: 0,
      retryStrategy: "isolated",
      fullyParallel: true,
      metadata: { appName: "demo" },
      use: { baseURL: "http://localhost:3000", trace: "on-first-retry" },
    });
  });

  it("fails on flaky tests and limits workers in CI", () => {
    process.env.CI = "1";
    const config = defineUITestConfig({ appName: "demo" });
    expect(config).toMatchObject({
      forbidOnly: true,
      failOnFlakyTests: true,
      retries: 1,
      workers: 2,
    });
  });

  it("takes the test lock before every server, and runs one worker per unit it holds", () => {
    delete process.env.CI;
    const web = { name: "web", command: "serve", url: "http://127.0.0.1:4000" };
    const config = defineUITestConfig({ appName: "demo", webServer: web, lock: { weight: 3 } });
    const servers = config.webServer as { name?: string }[];
    expect(servers.map((server) => server.name)).toEqual(["test-lock", "web"]);
    expect(config.workers).toBe(3);
    expect(defineUITestConfig({ appName: "demo" }).workers).toBe(2);
  });

  it("takes no lock when told not to", () => {
    const config = defineUITestConfig({ appName: "demo", lock: false });
    expect(config.webServer).toBeUndefined();
    expect(config.workers).toBeUndefined();
  });

  it("carries the spec manifest options in the metadata the specs command reads", () => {
    const config = defineUITestConfig({
      appName: "demo",
      specs: { router: "next", shared: ["src/app/globals.css"] },
    });
    expect(config.metadata).toEqual({
      appName: "demo",
      uiTestkit: { specs: { router: "next", shared: ["src/app/globals.css"] } },
    });
  });

  it("merges nested use and metadata overrides", () => {
    const config = defineUITestConfig({
      appName: "demo",
      overrides: { use: { locale: "bn-BD" }, metadata: { vertical: "restaurant" } },
    });
    expect(config.use).toMatchObject({ baseURL: "http://localhost:3000", locale: "bn-BD" });
    expect(config.metadata).toEqual({ appName: "demo", vertical: "restaurant" });
  });
});
