import { test as base, expect } from "@playwright/test";
import {
  BrowserDiagnostics,
  DEFAULT_DIAGNOSTICS,
  type UIDiagnosticsOptions,
} from "./diagnostics.js";

interface UITestOptions {
  uiDiagnostics: UIDiagnosticsOptions;
}

interface InternalFixtures {
  _browserDiagnostics: undefined;
}

export const test = base.extend<UITestOptions & InternalFixtures>({
  uiDiagnostics: [{ ...DEFAULT_DIAGNOSTICS }, { option: true }],
  _browserDiagnostics: [
    async ({ page, uiDiagnostics }, use, testInfo) => {
      const diagnostics = new BrowserDiagnostics(uiDiagnostics);
      const stop = diagnostics.observe(page);
      await use(undefined);
      stop();
      await diagnostics.attach(testInfo);
      const failure = diagnostics.failureMessage();
      if (failure && testInfo.status === testInfo.expectedStatus) throw new Error(failure);
    },
    { auto: true },
  ],
});

/** The diagnostics a test fails on, extended for one that expects a refusal: `test.use({ uiDiagnostics: allowing(/401/) })`. */
export function allowing(...messages: RegExp[]): UIDiagnosticsOptions {
  return {
    ...DEFAULT_DIAGNOSTICS,
    ignoredMessages: [...DEFAULT_DIAGNOSTICS.ignoredMessages, ...messages],
  };
}

export type { UIDiagnosticsOptions } from "./diagnostics.js";
export { DEFAULT_DIAGNOSTICS, expect };
