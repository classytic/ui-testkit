import { createHash, randomUUID } from "node:crypto";
import type { TestInfo } from "@playwright/test";

const processRunId = `local-${process.pid}-${randomUUID().slice(0, 8)}`;

export function testRunId(env: NodeJS.ProcessEnv = process.env): string {
  return sanitize(env.UI_TEST_RUN_ID ?? env.GITHUB_RUN_ID ?? env.CI_PIPELINE_ID ?? processRunId);
}

export function testNamespace(testInfo: TestInfo, prefix = "e2e"): string {
  const digest = createHash("sha256").update(testInfo.testId).digest("hex").slice(0, 10);
  return `${sanitize(prefix)}-${testRunId()}-w${testInfo.workerIndex}-${digest}`.slice(0, 100);
}

function sanitize(value: string): string {
  const normalized = value
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (!normalized) throw new Error("Test identity must contain a letter or number");
  return normalized;
}
