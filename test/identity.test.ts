import { describe, expect, it } from "vitest";
import { testRunId } from "../src/identity.js";

describe("testRunId", () => {
  it("prefers an explicit stable run id and sanitizes it", () => {
    expect(testRunId({ UI_TEST_RUN_ID: "PR 42 / Attempt 2" })).toBe("pr-42-attempt-2");
  });

  it("refuses an unusable run id", () => {
    expect(() => testRunId({ UI_TEST_RUN_ID: "!!!" })).toThrow(/letter or number/);
  });
});
