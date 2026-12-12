import { describe, expect, it } from "vitest";
import { allowing, DEFAULT_DIAGNOSTICS } from "../src/fixtures.js";

describe("allowing", () => {
  it("adds ignored messages to the defaults without changing the defaults", () => {
    const options = allowing(/status of 401/);
    expect(options.ignoredMessages).toEqual([
      ...DEFAULT_DIAGNOSTICS.ignoredMessages,
      /status of 401/,
    ]);
    expect(options.failOnConsoleError).toBe(true);
    expect(DEFAULT_DIAGNOSTICS.ignoredMessages).toHaveLength(1);
  });
});
