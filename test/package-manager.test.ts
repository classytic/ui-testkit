import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { packageManagerCommand } from "../src/package-manager.js";

let root: string;
let repo: string;
let bin: string;

/** A global install as npm lays one out: the shim directory holds `node_modules/<name>/bin/<name>.cjs`. */
function install(dir: string, name: string): string {
  const entry = path.join(dir, "node_modules", name, "bin", `${name}.cjs`);
  mkdirSync(path.dirname(entry), { recursive: true });
  writeFileSync(entry, "");
  writeFileSync(path.join(dir, `${name}.cmd`), "");
  return entry;
}

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), "ui-testkit-pm-"));
  repo = path.join(root, "repo");
  bin = path.join(root, "bin");
  mkdirSync(path.join(repo, "apps", "test-ui"), { recursive: true });
  mkdirSync(bin);
  writeFileSync(
    path.join(repo, "package.json"),
    JSON.stringify({ packageManager: "pnpm@12.28.0" }),
  );
  writeFileSync(
    path.join(repo, "apps", "test-ui", "package.json"),
    JSON.stringify({ name: "test-ui" }),
  );
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const cwd = () => path.join(repo, "apps", "test-ui");
/** A Node directory with no package manager beside it, so only the test's PATH counts. */
const bareNode = () => path.join(root, "node");

describe("packageManagerCommand", () => {
  it("finds the declared pnpm on PATH with npm_execpath unset", () => {
    const entry = install(bin, "pnpm");
    expect(packageManagerCommand(cwd(), { PATH: bin }, bareNode())).toEqual({
      name: "pnpm",
      file: process.execPath,
      args: [entry],
    });
  });

  it("uses npm_execpath when it names the declared manager", () => {
    const running = install(bin, "pnpm");
    expect(
      packageManagerCommand(cwd(), { PATH: "", npm_execpath: running }, bareNode()),
    ).toMatchObject({ args: [running] });
  });

  it("never runs npm in a pnpm repo: npm on PATH and in npm_execpath is passed over", () => {
    const npm = install(bin, "npm");
    const elsewhere = path.join(root, "other");
    const pnpm = install(elsewhere, "pnpm");
    expect(
      packageManagerCommand(
        cwd(),
        { PATH: [bin, elsewhere].join(path.delimiter), npm_execpath: npm },
        bareNode(),
      ),
    ).toMatchObject({ name: "pnpm", args: [pnpm] });
  });

  it("refuses, naming the declaration, when the declared manager is nowhere", () => {
    install(bin, "npm");
    expect(() => packageManagerCommand(cwd(), { PATH: bin }, bareNode())).toThrow(
      /pnpm \(declared by .*package\.json\) was not found/,
    );
  });

  it("finds the copy installed beside node when PATH has none", () => {
    const entry = install(bareNode(), "pnpm");
    expect(packageManagerCommand(cwd(), { PATH: bin }, bareNode())).toMatchObject({
      args: [entry],
    });
  });

  it("reads the lockfile when no packageManager field is declared", () => {
    writeFileSync(path.join(repo, "package.json"), "{}");
    writeFileSync(path.join(repo, "package-lock.json"), "{}");
    const npm = install(bin, "npm");
    expect(packageManagerCommand(cwd(), { PATH: bin }, bareNode())).toMatchObject({
      name: "npm",
      args: [npm],
    });
  });
});
