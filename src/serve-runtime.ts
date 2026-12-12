import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { buildKey, readStamp, writeStamp } from "./build-stamp.js";
import { log, run, watchRunner } from "./runtime.js";
import type { ServeSpec } from "./serve.js";

/** @internal */
export interface BuildOutcome {
  built: boolean;
  /** Why it built, or `fresh` when the stamp matched. */
  reason: "fresh" | "no stamp" | "build output missing" | "UI_TEST_REBUILD=1" | "inputs changed";
  key: string;
  exitCode: number;
}

/** Build unless the stamp matches the inputs and the output exists; the stamp is written only after a green build. @internal */
export async function ensureBuild(
  spec: ServeSpec,
  cwd: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<BuildOutcome> {
  const stampFile = path.resolve(cwd, spec.stamp.file);
  const bakedEnv: Record<string, string> = {};
  for (const [key, value] of Object.entries(env)) {
    const baked =
      spec.stamp.envKeys.includes(key) ||
      spec.stamp.envPrefixes.some((prefix) => key.startsWith(prefix));
    if (value !== undefined && baked) bakedEnv[key] = value;
  }
  const t0 = Date.now();
  const current = buildKey({
    cwd,
    inputs: spec.stamp.inputs,
    ignore: spec.stamp.ignore,
    command: [spec.build.command ?? spec.build.module ?? "", ...(spec.build.args ?? [])],
    env: bakedEnv,
    watchDist: spec.stamp.watchDist,
  });
  const hashSecs = ((Date.now() - t0) / 1000).toFixed(1);
  const previous = readStamp(stampFile);
  const outputPresent =
    spec.stamp.output === null || existsSync(path.resolve(cwd, spec.stamp.output));
  const reason: BuildOutcome["reason"] = !previous
    ? "no stamp"
    : !outputPresent
      ? "build output missing"
      : env.UI_TEST_REBUILD === "1"
        ? "UI_TEST_REBUILD=1"
        : previous.key !== current.key
          ? "inputs changed"
          : "fresh";
  if (reason === "fresh") {
    log(
      spec.name,
      `build ${current.key.slice(0, 8)} matches its ${current.files} input files (hashed in ${hashSecs}s); reusing it`,
    );
    return { built: false, reason, key: current.key, exitCode: 0 };
  }
  log(spec.name, `building (${reason}; ${current.files} input files hashed in ${hashSecs}s)`);
  rmSync(stampFile, { force: true });
  const started = Date.now();
  const kept = spec.preserve
    .map((file) => path.resolve(cwd, file))
    .filter((file) => existsSync(file))
    .map((file) => ({ file, content: readFileSync(file) }));
  const build = run(spec.build, cwd, "stderr", env);
  watchRunner(() => build.child.kill(), env);
  const exitCode = await build.done;
  for (const { file, content } of kept) {
    if (!existsSync(file) || !readFileSync(file).equals(content)) writeFileSync(file, content);
  }
  const buildSeconds = Math.round((Date.now() - started) / 100) / 10;
  if (exitCode !== 0) {
    log(spec.name, `build failed with exit ${exitCode} after ${buildSeconds}s`);
    return { built: true, reason, key: current.key, exitCode };
  }
  writeStamp(stampFile, { ...current, builtAt: new Date().toISOString(), buildSeconds });
  log(spec.name, `built in ${buildSeconds}s`);
  return { built: true, reason, key: current.key, exitCode };
}

/** Build if stale, then run the server until it exits, a stop signal arrives or the runner is gone. */
export async function serve(
  spec: ServeSpec,
  cwd: string,
  env: NodeJS.ProcessEnv = process.env,
): Promise<number> {
  const build = await ensureBuild(spec, cwd, env);
  if (build.exitCode !== 0) return build.exitCode;
  const server = run(spec.start, cwd, "inherit", env);
  const stop = () => server.child.kill();
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.once(signal, stop);
  watchRunner(stop, env);
  return server.done;
}
