import path from "node:path";
import { describe, expect, it } from "vitest";
import { nextProductionServer, nextRouteSources } from "../src/next.js";
import { SERVE_SPEC_ENV, type ServeSpec } from "../src/serve.js";

const app = path.resolve(import.meta.dirname, "fixtures/next-app");

describe("nextRouteSources", () => {
  const resolve = nextRouteSources("app");

  it("walks route groups and collects every layout above the page", () => {
    expect(resolve("/products", app)).toEqual(["app/(shop)/products/page.tsx", "app/layout.tsx"]);
  });

  it("prefers a static segment and falls back to a dynamic one", () => {
    expect(resolve("/dashboard/orders", app)).toEqual([
      "app/dashboard/layout.tsx",
      "app/dashboard/orders/page.tsx",
      "app/layout.tsx",
    ]);
    expect(resolve("/dashboard/settings", app)).toEqual([
      "app/dashboard/[section]/page.tsx",
      "app/dashboard/layout.tsx",
      "app/layout.tsx",
    ]);
  });

  it("returns nothing for a route with no page or no app directory", () => {
    expect(resolve("/sign-in", app)).toEqual([]);
    expect(nextRouteSources("missing")("/", app)).toEqual([]);
  });
});

describe("nextProductionServer", () => {
  it("builds with next build and serves with next start, never next dev", () => {
    const server = nextProductionServer({
      port: 4310,
      buildArgs: ["--webpack"],
      env: { NEXT_PUBLIC_API_URL: "http://api" },
    });
    expect(server).toMatchObject({ url: "http://127.0.0.1:4310/", stderr: "pipe" });
    const spec = JSON.parse(server.env?.[SERVE_SPEC_ENV] ?? "{}") as ServeSpec;
    expect(spec.build).toEqual({ module: "next/dist/bin/next", args: ["build", "--webpack"] });
    expect(spec.preserve).toEqual(["next-env.d.ts", "tsconfig.json"]);
    expect(spec.start).toEqual({
      module: "next/dist/bin/next",
      args: ["start", "--port", "4310", "--hostname", "127.0.0.1"],
    });
    expect(JSON.stringify(spec)).not.toMatch(/"dev"/);
    expect(spec.stamp).toMatchObject({
      file: ".next/ui-testkit-build.json",
      output: ".next/BUILD_ID",
      envPrefixes: ["NEXT_PUBLIC_"],
    });
    expect(spec.stamp.ignore).toEqual(
      expect.arrayContaining([".next/**", "next-env.d.ts", "tests/**"]),
    );
    expect(server.env).toMatchObject({
      NEXT_TELEMETRY_DISABLED: "1",
      NEXT_PUBLIC_API_URL: "http://api",
    });
  });
});
