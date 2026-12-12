import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildSpecManifest,
  declaredCovers,
  importSpecifiers,
  routesOf,
  selectSpecs,
} from "../src/manifest.js";
import { nextRouteSources } from "../src/next.js";

const app = path.resolve(import.meta.dirname, "fixtures/next-app");
const specs = ["tests/products.pw.ts", "tests/orders.pw.ts"].map((file) => path.join(app, file));

const manifest = () =>
  buildSpecManifest({
    app: "fixture",
    root: app,
    config: path.join(app, "playwright.config.ts"),
    testDir: path.join(app, "tests"),
    specFiles: specs,
    options: { router: "next", shared: ["next.config.*"] },
    resolveRoute: nextRouteSources("app"),
  });

describe("spec text", () => {
  it("reads literal routes, dropping query and hash, with template parts as a dynamic segment", () => {
    expect(
      routesOf(
        `await page.goto("/a/b/?x=1"); page.goto(\`/p/\${id}#h\`); page.goto(url); page.goto('/')`,
      ),
    ).toEqual(["/", "/a/b", "/p/:param"]);
  });

  it("reads @covers globs from comment lines only", () => {
    expect(
      declaredCovers("// @covers src/a/** b.ts\n * @covers c/*.css\nconst x = '@covers no';"),
    ).toEqual(["b.ts", "c/*.css", "src/a/**"]);
  });

  it("keeps runtime imports and drops type-only ones", () => {
    const text = [
      'import type { A } from "./types";',
      'export type { B } from "./more-types";',
      'import { c } from "./c";',
      'import "./side-effect";',
      'const d = await import("./d");',
      'export { e } from "@/e";',
    ].join("\n");
    expect(importSpecifiers(text).sort()).toEqual(["./c", "./d", "./side-effect", "@/e"]);
  });
});

describe("buildSpecManifest", () => {
  it("derives each spec's routes, app sources, helpers and declared globs", () => {
    const built = manifest();
    expect(built.config).toBe("playwright.config.ts");
    expect(built.testDir).toBe("tests");
    const products = built.specs.find((spec) => spec.file === "tests/products.pw.ts");
    expect(products).toEqual({
      file: "tests/products.pw.ts",
      routes: ["/products", "/products/:param"],
      sources: [
        "app/(shop)/products/[id]/page.tsx",
        "app/(shop)/products/page.tsx",
        "app/layout.tsx",
        "src/components/price.ts",
        "src/components/product-card.tsx",
      ],
      helpers: [],
      covers: ["public/brand/*.svg", "src/styles/**"],
    });
    const orders = built.specs.find((spec) => spec.file === "tests/orders.pw.ts");
    // The helper's route counts; the static `orders` segment wins over its `[section]` sibling; type imports reach nothing.
    expect(orders?.routes).toEqual(["/dashboard/orders", "/sign-in"]);
    expect(orders?.helpers).toEqual(["tests/support/sign-in.ts"]);
    expect(orders?.sources).toEqual([
      "app/dashboard/layout.tsx",
      "app/dashboard/orders/page.tsx",
      "app/layout.tsx",
      "src/components/price.ts",
      "src/screens/orders.tsx",
    ]);
  });
});

describe("selectSpecs", () => {
  it("selects by source, helper, the spec itself and a declared glob", () => {
    const built = manifest();
    expect(selectSpecs(built, ["src/components/product-card.tsx"]).specs).toEqual([
      "tests/products.pw.ts",
    ]);
    expect(selectSpecs(built, [path.join(app, "src/components/price.ts")]).specs).toEqual([
      "tests/orders.pw.ts",
      "tests/products.pw.ts",
    ]);
    expect(selectSpecs(built, ["tests/support/sign-in.ts"]).reasons).toEqual({
      "tests/orders.pw.ts": "tests/support/sign-in.ts",
    });
    expect(selectSpecs(built, ["src/styles/theme/dark.css"]).specs).toEqual([
      "tests/products.pw.ts",
    ]);
    expect(selectSpecs(built, ["tests/orders.pw.ts"]).specs).toEqual(["tests/orders.pw.ts"]);
  });

  it("selects nothing for a path no spec reaches, and a type-only module reaches none", () => {
    const built = manifest();
    expect(selectSpecs(built, ["src/screens/types.ts", "README.md"])).toEqual({
      all: false,
      specs: [],
      reasons: {},
    });
  });

  it("selects every spec for a shared path", () => {
    const built = manifest();
    for (const shared of ["playwright.config.ts", "package.json", "next.config.mjs"]) {
      expect(selectSpecs(built, [shared])).toMatchObject({
        all: true,
        specs: built.specs.map((spec) => spec.file),
      });
    }
  });
});
