import { existsSync } from "node:fs";
import path from "node:path";
import { nodeCommand, RUNNER_PID_ENV, type UIWebServer } from "./serve.js";

/**
 * The machine test lock a spec run takes before it builds or launches a browser. The lock itself is a library the
 * workspace provides (the `test-lock` contract below); outside a workspace that has one, nothing is taken.
 */
export interface UITestLockOptions {
  /** Worker units the run holds: one per browser worker. `"all"` takes the machine. Default: 2. */
  weight?: number | "all";
  /** The holder's name in the lock's status. Default: `UI_TEST_LOCK_AS`, else `playwright`. */
  as?: string;
  /** The lock library's path relative to a workspace root, searched upward from the app. */
  marker?: string;
  /** The environment variable an outer runner's live lease arrives in; that lease is used instead of a new one. */
  leaseEnv?: string;
  /** Milliseconds to wait in line before the run fails. Default: 60 minutes. */
  waitMs?: number;
}

/** The workspace lock library's contract (`scripts/lib/test-lock.mjs` in the commerce workspace). */
export interface TestLockLibrary {
  lockDir(env?: NodeJS.ProcessEnv): string;
  newLeaseId(pid?: number): string;
  acquire(
    dir: string,
    request: TestLockRequest,
    options: { waitMs?: number; onWait?: (wait: TestLockWait) => void },
  ): Promise<{ granted: boolean; lease?: { id: string; weight: number }; timedOut?: boolean }>;
  heartbeat(dir: string, id: string): boolean;
  release(dir: string, id: string, options?: { secs?: number }): unknown;
  leaseLive(dir: string, id: string | undefined): { ok: boolean; reason?: string };
  describeWait(wait: TestLockWait): string;
}

export interface TestLockRequest {
  id: string;
  as: string;
  label: string;
  cmd: string;
  weight: number | "all";
  pid: number;
  mode: "run";
}

export interface TestLockWait {
  /** One reclaimed lease when the call reports a reclaim; a wait result carries an array here instead. */
  reclaimed?: { as: string; label: string; why: string } | unknown[];
  [key: string]: unknown;
}

/** One unit per browser worker; `defineUITestConfig` runs that many workers locally. */
export const BROWSER_LOCK_WEIGHT = 2;
const DEFAULT_LOCK_MARKER = "scripts/lib/test-lock.mjs";
const DEFAULT_LEASE_ENV = "COMMERCE_TEST_LEASE";
export const LOCK_SPEC_ENV = "UI_TESTKIT_LOCK";
/** The line the holder prints once the run may start; `none` when no lock library was found. @internal */
export const LOCK_READY = /\[ui-testkit\] test lock: (?<UI_TEST_LOCK_LEASE>\S+)/;

export interface LockSpec {
  label: string;
  as: string;
  weight: number | "all";
  marker: string;
  leaseEnv: string;
  waitMs: number;
}

/** The holder's request, validated in the runner so a bad weight fails at config load. @internal */
export function lockSpec(
  appName: string,
  options: UITestLockOptions = {},
  env = process.env,
): LockSpec {
  const weight = options.weight ?? BROWSER_LOCK_WEIGHT;
  if (weight !== "all" && !(Number.isInteger(weight) && weight > 0)) {
    throw new Error(`lock.weight must be a positive integer or "all", got ${String(weight)}`);
  }
  return {
    label: `playwright ${appName}`,
    as: options.as ?? env.UI_TEST_LOCK_AS ?? "playwright",
    weight,
    marker: options.marker ?? DEFAULT_LOCK_MARKER,
    leaseEnv: options.leaseEnv ?? DEFAULT_LEASE_ENV,
    waitMs: options.waitMs ?? 60 * 60_000,
  };
}

/**
 * The lock library for a run in `cwd`: `UI_TEST_LOCK_LIB`, else `COMMERCE_WORKSPACE` plus the marker, else the nearest
 * ancestor holding the marker. Null outside a workspace (a fresh clone, CI), where no lock is taken.
 */
export function findLockLibrary(
  cwd: string,
  marker: string,
  env: NodeJS.ProcessEnv = process.env,
  exists: (file: string) => boolean = existsSync,
): string | null {
  if (env.UI_TEST_LOCK_LIB) return path.resolve(env.UI_TEST_LOCK_LIB);
  if (env.COMMERCE_WORKSPACE) {
    const candidate = path.join(env.COMMERCE_WORKSPACE, marker);
    return exists(candidate) ? candidate : null;
  }
  let dir = path.resolve(cwd);
  for (;;) {
    const candidate = path.join(dir, marker);
    if (exists(candidate)) return candidate;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

/**
 * The first `webServer` entry: a process that waits in the lock's line, holds the lease (heartbeat) for the run and
 * releases it when Playwright stops the servers. Playwright starts servers before global setup, so a lock taken
 * anywhere later would let the build run unleased.
 */
export function testLockServer(appName: string, options: UITestLockOptions = {}): UIWebServer {
  const spec = lockSpec(appName, options);
  return {
    name: "test-lock",
    command: nodeCommand("lock-holder"),
    wait: { stdout: LOCK_READY },
    timeout: spec.waitMs + 60_000,
    stdout: "ignore",
    stderr: "pipe",
    gracefulShutdown: { signal: "SIGTERM", timeout: 5_000 },
    env: { [LOCK_SPEC_ENV]: JSON.stringify(spec), [RUNNER_PID_ENV]: String(process.pid) },
  };
}
