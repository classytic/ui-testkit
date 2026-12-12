import { EventEmitter } from "node:events";
import type { Page } from "@playwright/test";
import { describe, expect, it } from "vitest";
import { BrowserDiagnostics, DEFAULT_DIAGNOSTICS } from "../src/diagnostics.js";

describe("BrowserDiagnostics", () => {
  it("starts clean", () => {
    const diagnostics = new BrowserDiagnostics(DEFAULT_DIAGNOSTICS);
    expect(diagnostics.failureMessage()).toBeNull();
    expect(diagnostics.entries).toEqual([]);
  });

  it("classifies browser console errors and can detach cleanly", () => {
    const page = new EventEmitter() as unknown as Page;
    const diagnostics = new BrowserDiagnostics({ ...DEFAULT_DIAGNOSTICS });
    const stop = diagnostics.observe(page);
    (page as unknown as EventEmitter).emit("console", {
      type: () => "error",
      text: () => "Hydration failed",
    });
    stop();
    expect(diagnostics.failureMessage()).toContain("console: Hydration failed");
    expect((page as unknown as EventEmitter).listenerCount("console")).toBe(0);
  });

  it("retains ignored diagnostics without failing the test", () => {
    const page = new EventEmitter() as unknown as Page;
    const diagnostics = new BrowserDiagnostics({
      ...DEFAULT_DIAGNOSTICS,
      ignoredMessages: [/known browser warning/],
    });
    diagnostics.observe(page);
    (page as unknown as EventEmitter).emit("console", {
      type: () => "error",
      text: () => "known browser warning",
    });
    expect(diagnostics.entries).toHaveLength(1);
    expect(diagnostics.failureMessage()).toBeNull();
  });

  it.each(["net::ERR_ABORTED", "NS_BINDING_ABORTED", "Load request cancelled"])(
    "does not fail on a request canceled by navigation or teardown: %s",
    (errorText) => {
      const page = new EventEmitter() as unknown as Page;
      const diagnostics = new BrowserDiagnostics({ ...DEFAULT_DIAGNOSTICS });
      diagnostics.observe(page);
      (page as unknown as EventEmitter).emit("requestfailed", {
        failure: () => ({ errorText }),
        url: () => "https://example.test/dashboard",
      });
      expect(diagnostics.entries).toHaveLength(1);
      expect(diagnostics.failureMessage()).toBeNull();
    },
  );
});
