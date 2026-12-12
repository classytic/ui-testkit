import { type ChildProcess, spawn } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import type { CommandLine } from "./serve.js";

/** The executable and arguments for a command line; a `module` runs with this Node, resolved from `cwd`. */
function resolveCommand(
  line: CommandLine,
  cwd: string,
): { file: string; args: string[]; shell: boolean } {
  const args = line.args ?? [];
  if (line.module) {
    const resolved = createRequire(path.join(cwd, "package.json")).resolve(line.module);
    return { file: process.execPath, args: [resolved, ...args], shell: false };
  }
  const command = line.command as string;
  // A bare name (`npm`, `pnpm`) needs the Windows shell to resolve its `.cmd` shim.
  return { file: command, args, shell: process.platform === "win32" && !path.isAbsolute(command) };
}

export function run(
  line: CommandLine,
  cwd: string,
  stdio: "inherit" | "stderr",
  env: NodeJS.ProcessEnv = process.env,
): { child: ChildProcess; done: Promise<number> } {
  const { file, args, shell } = resolveCommand(line, cwd);
  const child = spawn(file, args, {
    cwd,
    env,
    shell,
    stdio: stdio === "inherit" ? ["ignore", "inherit", "inherit"] : ["ignore", 2, 2],
    windowsHide: true,
  });
  const done = new Promise<number>((resolve) => {
    child.on("error", (error) => {
      process.stderr.write(`${error.message}\n`);
      resolve(1);
    });
    child.on("exit", (code, signal) => resolve(code ?? (signal ? 1 : 0)));
  });
  return { child, done };
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** Calls `onGone` once the Playwright runner named by `UI_TEST_RUNNER_PID` exits; a no-op when it is unset. */
export function watchRunner(
  onGone: () => void,
  env: NodeJS.ProcessEnv = process.env,
  everyMs = 2_000,
): void {
  const pid = Number(env.UI_TEST_RUNNER_PID);
  if (!Number.isInteger(pid) || pid <= 0) return;
  const timer = setInterval(() => {
    if (isAlive(pid)) return;
    clearInterval(timer);
    onGone();
  }, everyMs);
  timer.unref();
}

export function log(name: string, message: string): void {
  process.stderr.write(`[ui-testkit] ${name}: ${message}\n`);
}
