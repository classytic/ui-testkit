import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { matchesGlob } from "../src/paths.js";
import { parseSpecsArgs, runSpecsCommand } from "../src/specs-command.js";

const app = path.resolve(import.meta.dirname, "fixtures/next-app");

describe("ui-testkit specs", () => {
  it("parses its arguments and refuses anything else", () => {
    expect(
      parseSpecsArgs(["specs", "--json", "--changed", "a.ts", "b.ts", "--config", "c.ts"]),
    ).toEqual({
      json: true,
      changed: ["a.ts", "b.ts"],
      config: "c.ts",
    });
    expect(parseSpecsArgs(["specs", "--write", "--project", "ui", "--app-root", "../web"])).toEqual(
      {
        json: false,
        write: "tests/generated/browser-specs.json",
        projects: ["ui"],
        appRoot: "../web",
      },
    );
    expect(parseSpecsArgs(["specs", "--bogus"])).toBeNull();
    expect(parseSpecsArgs(["run"])).toBeNull();
  });

  it("lists the config's specs through Playwright and maps them with the config's options", {
    timeout: 60_000,
  }, () => {
    const result = runSpecsCommand({ json: true }, app);
    expect(result.code).toBe(0);
    const manifest = JSON.parse(result.out);
    expect(manifest).toMatchObject({
      app: "fixture",
      config: "playwright.config.ts",
      testDir: "tests",
    });
    expect(manifest.shared).toContain("next.config.*");
    expect(manifest.specs.map((spec: { file: string }) => spec.file)).toEqual([
      "tests/orders.pw.ts",
      "tests/products.pw.ts",
    ]);
    expect(manifest.specs[0].sources).toContain("app/dashboard/orders/page.tsx");
  });

  it("selects by changed path", { timeout: 60_000 }, () => {
    const result = runSpecsCommand(
      { json: true, changed: ["src/components/product-card.tsx"] },
      app,
    );
    expect(JSON.parse(result.out)).toMatchObject({ all: false, specs: ["tests/products.pw.ts"] });
  });

  it("fails with Playwright's message when the config does not load", { timeout: 60_000 }, () => {
    const result = runSpecsCommand({ json: true, config: "missing.config.ts" }, app);
    expect(result.code).toBe(1);
    expect(result.out).toMatch(/ui-testkit specs:/);
  });
});

describe("ui-testkit specs --write", () => {
  it("writes the list check reads: app-relative specs, covers as paths and prefixes, and the run", {
    timeout: 60_000,
  }, () => {
    const out = mkdtempSync(path.join(tmpdir(), "ui-testkit-list-"));
    try {
      const file = path.join(out, "list.json");
      const result = runSpecsCommand({ json: false, write: file, projects: ["chromium"] }, app);
      expect(result.code).toBe(0);
      const list = JSON.parse(readFileSync(file, "utf8"));
      expect(list.app).toBe("fixture");
      expect(list.run.cmd).toBe("node");
      expect(list.run.args.slice(1)).toEqual([
        "test",
        "--config",
        "playwright.config.ts",
        "--project=chromium",
      ]);
      expect(list.run.args[0]).toMatch(/@playwright\/test\/cli\.js$/);
      const products = list.specs.find(
        (spec: { file: string }) => spec.file === "tests/products.pw.ts",
      );
      // Derived sources, the declared globs as directory prefixes, and the shared config files.
      expect(products.covers).toEqual(
        expect.arrayContaining([
          "src/components/product-card.tsx",
          "src/styles/",
          "public/brand/",
          "package.json",
        ]),
      );
      const orders = list.specs.find(
        (spec: { file: string }) => spec.file === "tests/orders.pw.ts",
      );
      expect(orders.covers).toContain("tests/support/sign-in.ts");
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  });

  it("lists only the specs the named projects run", { timeout: 60_000 }, () => {
    const out = mkdtempSync(path.join(tmpdir(), "ui-testkit-list-"));
    try {
      const file = path.join(out, "list.json");
      runSpecsCommand({ json: false, write: file, projects: ["orders-only"] }, app);
      const list = JSON.parse(readFileSync(file, "utf8"));
      expect(list.specs.map((spec: { file: string }) => spec.file)).toEqual(["tests/orders.pw.ts"]);
      expect(list.run.args).toContain("--project=orders-only");
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  });

  it("rebases every path on a sibling app root", { timeout: 60_000 }, () => {
    const out = mkdtempSync(path.join(tmpdir(), "ui-testkit-list-"));
    try {
      const file = path.join(out, "list.json");
      runSpecsCommand({ json: false, write: file, appRoot: "app" }, app);
      const list = JSON.parse(readFileSync(file, "utf8"));
      expect(list.specs.map((spec: { file: string }) => spec.file)).toContain(
        "../tests/products.pw.ts",
      );
      expect(list.run.args).toContain("../playwright.config.ts");
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  });
});

describe("matchesGlob", () => {
  it("reads **, *, ? and {a,b}, and a slashless glob at any depth", () => {
    expect(matchesGlob("src/a/b/c.ts", "src/**/*.ts")).toBe(true);
    expect(matchesGlob("src/c.ts", "src/**/*.ts")).toBe(true);
    expect(matchesGlob("src/a/c.ts", "src/*.ts")).toBe(false);
    expect(matchesGlob("playwright.config.mts", "playwright.config.{ts,mts}")).toBe(true);
    expect(matchesGlob("deep/dir/x.md", "*.md")).toBe(true);
    expect(matchesGlob("./a1.ts", "a?.ts")).toBe(true);
    expect(matchesGlob("src\\win\\x.ts", "src/win/*.ts")).toBe(true);
  });
});
