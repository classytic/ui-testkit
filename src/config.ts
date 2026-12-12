import {
  defineConfig,
  devices,
  type PlaywrightTestConfig,
  type PlaywrightTestProject,
} from "@playwright/test";
import type { UIDiagnosticsOptions } from "./diagnostics.js";
import { BROWSER_LOCK_WEIGHT, testLockServer, type UITestLockOptions } from "./lock.js";
import type { SpecManifestOptions } from "./manifest.js";
import type { UIWebServer } from "./serve.js";

export interface UITestConfigInput {
  appName: string;
  testDir?: string;
  baseURL?: string;
  /** Projects; `use.uiDiagnostics` sets what the shared fixtures fail on for that project. */
  projects?: PlaywrightTestProject<{ uiDiagnostics?: UIDiagnosticsOptions }>[];
  /** Servers the run needs, started in order after the test lock; `nextProductionServer` for a Next.js app. */
  webServer?: UIWebServer | UIWebServer[];
  /** The machine test lock the run holds from before the first build until the end. `false`: none. */
  lock?: UITestLockOptions | false;
  /** How `ui-testkit specs` maps each spec to what it covers. */
  specs?: SpecManifestOptions;
  outputDir?: string;
  overrides?: PlaywrightTestConfig;
}

export function defineUITestConfig(input: UITestConfigInput): PlaywrightTestConfig {
  const ci = Boolean(process.env.CI);
  const overrides = input.overrides ?? {};
  const defaultUse = {
    baseURL: input.baseURL ?? process.env.UI_TEST_BASE_URL ?? "http://localhost:3000",
    trace: "on-first-retry" as const,
    screenshot: "only-on-failure" as const,
    video: "off" as const,
  };
  const servers = input.webServer === undefined ? [] : [input.webServer].flat();
  const lock = input.lock === false ? null : (input.lock ?? {});
  const weight = lock ? (lock.weight ?? BROWSER_LOCK_WEIGHT) : undefined;
  // One browser worker per unit the lock holds; `"all"` and no lock leave Playwright's default.
  const localWorkers = typeof weight === "number" ? weight : undefined;
  const webServer = [...(lock ? [testLockServer(input.appName, lock)] : []), ...servers];

  return defineConfig({
    testDir: input.testDir ?? "./tests/e2e",
    outputDir: input.outputDir ?? "./test-results",
    fullyParallel: true,
    forbidOnly: ci,
    failOnFlakyTests: ci,
    retries: ci ? 1 : 0,
    retryStrategy: "isolated",
    workers: ci ? 2 : localWorkers,
    preserveOutput: "failures-only",
    reporter: ci ? [["blob"], ["list"]] : [["html", { open: "never" }], ["list"]],
    projects: input.projects ?? [
      {
        name: "desktop-chromium",
        use: { ...devices["Desktop Chrome"] },
      },
    ],
    ...(webServer.length > 0 ? { webServer } : {}),
    ...overrides,
    use: { ...defaultUse, ...overrides.use },
    expect: { timeout: 7_500, ...overrides.expect },
    metadata: {
      appName: input.appName,
      ...(input.specs ? { uiTestkit: { specs: input.specs } } : {}),
      ...overrides.metadata,
    },
  });
}
