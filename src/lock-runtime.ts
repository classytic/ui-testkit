import { pathToFileURL } from "node:url";
import { findLockLibrary, type LockSpec, type TestLockLibrary, type TestLockWait } from "./lock.js";
import { log } from "./runtime.js";

export interface HeldLock {
  /** The lease the run holds, the outer lease it reuses, or `none` outside a workspace. */
  lease: string;
  source: "none" | "outer" | "taken";
  /** Releases a lease this process took; a no-op for an outer lease or none. */
  release(): void;
}

/**
 * Take the machine test lock for a spec run: none when no lock library is found, the outer runner's lease when it is
 * live, else a lease of our own at `spec.weight`, heartbeated every 10 s until released. Null when the wait timed out.
 */
/** A line for one wait report: a reclaimed lease (an object), or the queue position (its `reclaimed` is an array). @internal */
export function waitMessage(
  lock: Pick<TestLockLibrary, "describeWait">,
  wait: TestLockWait,
): string {
  if (wait.reclaimed && !Array.isArray(wait.reclaimed)) {
    return `reclaimed ${wait.reclaimed.as}'s lease: ${wait.reclaimed.why}`;
  }
  return lock.describeWait(wait);
}

export async function holdLock(
  spec: LockSpec,
  cwd: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<HeldLock | null> {
  const library = findLockLibrary(cwd, spec.marker, env);
  if (!library) {
    log("test-lock", `no lock library (${spec.marker}) above ${cwd}; running unleased`);
    return { lease: "none", source: "none", release: () => {} };
  }
  const lock = (await import(pathToFileURL(library).href)) as TestLockLibrary;
  const dir = lock.lockDir(env);
  const outer = env[spec.leaseEnv];
  if (outer && lock.leaseLive(dir, outer).ok) {
    log("test-lock", `using the outer lease ${outer}`);
    return { lease: outer, source: "outer", release: () => {} };
  }
  const id = lock.newLeaseId(process.pid);
  const started = Date.now();
  const got = await lock.acquire(
    dir,
    {
      id,
      as: spec.as,
      label: spec.label,
      cmd: spec.label,
      weight: spec.weight,
      pid: process.pid,
      mode: "run",
    },
    {
      waitMs: spec.waitMs,
      onWait: (wait) => log("test-lock", waitMessage(lock, wait)),
    },
  );
  if (!got.granted) {
    log("test-lock", `waited ${Math.round(spec.waitMs / 60_000)} min without the lock`);
    return null;
  }
  log(
    "test-lock",
    `held ${id} at weight ${got.lease?.weight ?? spec.weight} after ${Math.round((Date.now() - started) / 1000)}s in line`,
  );
  const beat = setInterval(() => lock.heartbeat(dir, id), 10_000);
  let released = false;
  return {
    lease: id,
    source: "taken",
    release: () => {
      if (released) return;
      released = true;
      clearInterval(beat);
      lock.release(dir, id, { secs: (Date.now() - started) / 1000 });
    },
  };
}
