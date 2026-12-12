import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildKey } from "../src/build-stamp.js";
import { productionServer, RUNNER_PID_ENV, SERVE_SPEC_ENV, type ServeSpec } from "../src/serve.js";
import { ensureBuild, serve } from "../src/serve-runtime.js";

let app: string;

beforeEach(() => {
  app = mkdtempSync(path.join(tmpdir(), "ui-testkit-serve-"));
  writeFileSync(path.join(app, "package.json"), '{ "name": "app" }');
  mkdirSync(path.join(app, "src"));
  writeFileSync(path.join(app, "src/page.ts"), "export const v = 1;");
  // The "build" appends a line per run, so the test counts builds; it writes its output like a real build.
  writeFileSync(
    path.join(app, "build.mjs"),
    "import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';\n" +
      "mkdirSync('out', { recursive: true }); writeFileSync('out/BUILD_ID', 'x'); appendFileSync('builds.log', 'b\\n');\n" +
      "writeFileSync('env.d.ts', 'rewritten by the build');\n" +
      "if (process.env.FAIL_BUILD === '1') process.exit(3);\n",
  );
  writeFileSync(
    path.join(app, "start.mjs"),
    "import { appendFileSync } from 'node:fs'; appendFileSync('starts.log', 's\\n');\n",
  );
});

afterEach(() => rmSync(app, { recursive: true, force: true }));

const spec = (): ServeSpec => ({
  name: "app",
  preserve: ["env.d.ts"],
  build: { command: process.execPath, args: ["build.mjs"] },
  start: { command: process.execPath, args: ["start.mjs"] },
  stamp: {
    file: "out/stamp.json",
    output: "out/BUILD_ID",
    inputs: ["."],
    ignore: ["out/**", "*.log", "build.mjs", "start.mjs", "env.d.ts"],
    envPrefixes: ["PUBLIC_"],
    envKeys: ["API_ORIGIN"],
    watchDist: [],
  },
});
const builds = () => readFileSync(path.join(app, "builds.log"), "utf8").trim().split("\n").length;

describe("productionServer", () => {
  it("passes the build and server to the serve process and names the runner", () => {
    const server = productionServer({
      name: "web",
      cwd: "../web",
      build: { command: "pnpm", args: ["build"] },
      start: { command: "pnpm", args: ["start"] },
      url: "http://127.0.0.1:4000/health",
      stamp: { file: "dist/stamp.json" },
    });
    expect(server).toMatchObject({
      name: "web",
      cwd: "../web",
      url: "http://127.0.0.1:4000/health",
      reuseExistingServer: false,
    });
    expect(server.command).toMatch(/serve\.mjs"$/);
    expect(server.env?.[RUNNER_PID_ENV]).toBe(String(process.pid));
    expect(JSON.parse(server.env?.[SERVE_SPEC_ENV] ?? "{}")).toMatchObject({
      stamp: {
        file: "dist/stamp.json",
        output: null,
        inputs: ["."],
        watchDist: ["@classytic/", "@spinekit/"],
      },
    });
  });
});

describe("ensureBuild and serve", () => {
  it("builds once, reuses the build while the inputs match, and rebuilds on a change", async () => {
    const env = { PATH: process.env.PATH, PUBLIC_API: "a" };
    expect(await ensureBuild(spec(), app, env)).toMatchObject({
      built: true,
      reason: "no stamp",
      exitCode: 0,
    });
    expect(await ensureBuild(spec(), app, env)).toMatchObject({ built: false, reason: "fresh" });
    expect(builds()).toBe(1);
    writeFileSync(path.join(app, "src/page.ts"), "export const v = 2;");
    expect(await ensureBuild(spec(), app, env)).toMatchObject({
      built: true,
      reason: "inputs changed",
    });
    expect(await ensureBuild(spec(), app, { ...env, PUBLIC_API: "b" })).toMatchObject({
      reason: "inputs changed",
    });
    expect(
      await ensureBuild(spec(), app, { ...env, PUBLIC_API: "b", UI_TEST_REBUILD: "1" }),
    ).toMatchObject({
      reason: "UI_TEST_REBUILD=1",
    });
    expect(
      await ensureBuild(spec(), app, { ...env, PUBLIC_API: "b", API_ORIGIN: "http://api" }),
    ).toMatchObject({ reason: "inputs changed" });
    expect(
      await ensureBuild(spec(), app, {
        ...env,
        PUBLIC_API: "b",
        API_ORIGIN: "http://api",
        OTHER: "x",
      }),
    ).toMatchObject({ reason: "fresh" });
    rmSync(path.join(app, "out/BUILD_ID"));
    expect(
      await ensureBuild(spec(), app, { ...env, PUBLIC_API: "b", API_ORIGIN: "http://api" }),
    ).toMatchObject({ reason: "build output missing" });
    expect(builds()).toBe(6);
  });

  it("puts back a file the build rewrites, and leaves one that did not exist", async () => {
    writeFileSync(path.join(app, "env.d.ts"), "the developer's copy");
    await ensureBuild(spec(), app, { PATH: process.env.PATH });
    expect(readFileSync(path.join(app, "env.d.ts"), "utf8")).toBe("the developer's copy");
    rmSync(path.join(app, "env.d.ts"));
    await ensureBuild(spec(), app, { PATH: process.env.PATH, UI_TEST_REBUILD: "1" });
    expect(readFileSync(path.join(app, "env.d.ts"), "utf8")).toBe("rewritten by the build");
  });

  it("writes no stamp for a failed build, so the next run builds again", async () => {
    const failed = await ensureBuild(spec(), app, { PATH: process.env.PATH, FAIL_BUILD: "1" });
    expect(failed).toMatchObject({ built: true, exitCode: 3 });
    expect(await ensureBuild(spec(), app, { PATH: process.env.PATH })).toMatchObject({
      built: true,
      reason: "no stamp",
    });
  });

  it("starts the server over the build and returns its exit code; a failed build starts nothing", async () => {
    expect(await serve(spec(), app, { PATH: process.env.PATH })).toBe(0);
    expect(readFileSync(path.join(app, "starts.log"), "utf8")).toBe("s\n");
    rmSync(path.join(app, "out"), { recursive: true });
    expect(await serve(spec(), app, { PATH: process.env.PATH, FAIL_BUILD: "1" })).toBe(3);
    expect(readFileSync(path.join(app, "starts.log"), "utf8")).toBe("s\n");
  });
});

describe("buildKey", () => {
  const input = () => ({
    cwd: app,
    inputs: ["."],
    ignore: ["out/**"],
    command: ["build"],
    env: {},
    watchDist: ["@local/"],
  });

  it("ignores output and reports, and keys on content, command and environment", () => {
    const first = buildKey(input());
    mkdirSync(path.join(app, "out"));
    writeFileSync(path.join(app, "out/x.js"), "1");
    mkdirSync(path.join(app, "test-results"));
    writeFileSync(path.join(app, "test-results/r.json"), "{}");
    expect(buildKey(input()).key).toBe(first.key);
    expect(buildKey({ ...input(), command: ["build", "--webpack"] }).key).not.toBe(first.key);
    expect(buildKey({ ...input(), env: { NEXT_PUBLIC_X: "1" } }).key).not.toBe(first.key);
    writeFileSync(path.join(app, "src/page.ts"), "export const v = 1; ");
    expect(buildKey(input()).key).not.toBe(first.key);
  });

  it("keys on a watched dependency's installed dist and every dependency's manifest", () => {
    writeFileSync(
      path.join(app, "package.json"),
      '{ "name": "app", "dependencies": { "@local/ui": "1", "other": "1" } }',
    );
    for (const name of ["@local/ui", "other"]) {
      mkdirSync(path.join(app, "node_modules", name, "dist"), { recursive: true });
      writeFileSync(path.join(app, "node_modules", name, "package.json"), '{ "version": "1.0.0" }');
      writeFileSync(path.join(app, "node_modules", name, "dist/index.js"), "a");
    }
    const first = buildKey(input()).key;
    writeFileSync(path.join(app, "node_modules/other/dist/index.js"), "changed, not watched");
    expect(buildKey(input()).key).toBe(first);
    writeFileSync(path.join(app, "node_modules/@local/ui/dist/index.js"), "synced build");
    const second = buildKey(input()).key;
    expect(second).not.toBe(first);
    writeFileSync(path.join(app, "node_modules/other/package.json"), '{ "version": "1.0.1" }');
    expect(buildKey(input()).key).not.toBe(second);
  });
});
