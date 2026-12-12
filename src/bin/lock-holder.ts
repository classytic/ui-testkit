/**
 * The `testLockServer` process: hold the machine test lock (lock-runtime.ts), print the ready line Playwright waits
 * for, and keep the lease until Playwright stops the servers or the runner is gone (also while still in line).
 */
import { LOCK_SPEC_ENV, type LockSpec } from "../lock.js";
import { type HeldLock, holdLock } from "../lock-runtime.js";
import { watchRunner } from "../runtime.js";

const raw = process.env[LOCK_SPEC_ENV];
if (!raw) {
  process.stderr.write(
    `[ui-testkit] test-lock: ${LOCK_SPEC_ENV} is not set; use testLockServer() in the config\n`,
  );
  process.exit(2);
}
let held: HeldLock | null = null;
const stop = () => process.exit(0);
process.on("exit", () => held?.release());
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(signal, stop);
watchRunner(stop);
held = await holdLock(JSON.parse(raw) as LockSpec, process.cwd());
if (!held) process.exit(5);
setInterval(() => {}, 60_000);
process.stdout.write(`[ui-testkit] test lock: ${held.lease}\n`);
