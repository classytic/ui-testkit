import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import type { RouteSourceResolver } from "./manifest.js";
import { relativePosix } from "./paths.js";
import { productionServer, type UIWebServer } from "./serve.js";

export interface NextProductionServerOptions {
  /** The port `next start` listens on; keep it apart from the app's dev port. */
  port: number;
  hostname?: string;
  /** The app directory, relative to the config. Default: the config's directory. */
  cwd?: string;
  /** Extra `next build` arguments, as `["--webpack"]`. */
  buildArgs?: string[];
  /** Environment for the build and the server; these values and every `NEXT_PUBLIC_*` one enter the build key. */
  env?: Record<string, string>;
  /** The path that answers once the server is up. Default: `/`. */
  readyPath?: string;
  /** Globs relative to the app left out of the build key, beyond the defaults (the specs and Next's output). */
  ignore?: string[];
  /** Next's `distDir`. Default: `.next`. */
  distDir?: string;
  name?: string;
  timeout?: number;
  reuseExistingServer?: boolean;
}

/** Left out of a Next build's key: its output, files the build rewrites, and test folders. */
export const NEXT_BUILD_IGNORE = [
  ".next/**",
  ".next-*/**",
  "next-env.d.ts",
  "tests/**",
  "test/**",
  "e2e/**",
  "acceptance/**",
  "**/*.spec.{ts,tsx,js,mjs}",
  "**/*.test.{ts,tsx,js,mjs}",
  "**/*.md",
  ".state/**",
  "coverage/**",
  ".turbo/**",
];

/** `next build` once per run (skipped while the build key matches), then `next start` on `port`. Never `next dev`. */
export function nextProductionServer(options: NextProductionServerOptions): UIWebServer {
  const distDir = options.distDir ?? ".next";
  const hostname = options.hostname ?? "127.0.0.1";
  return productionServer({
    name: options.name ?? "next start",
    ...(options.cwd ? { cwd: options.cwd } : {}),
    build: { module: "next/dist/bin/next", args: ["build", ...(options.buildArgs ?? [])] },
    start: {
      module: "next/dist/bin/next",
      args: ["start", "--port", String(options.port), "--hostname", hostname],
    },
    url: `http://${hostname}:${options.port}${options.readyPath ?? "/"}`,
    env: { NEXT_TELEMETRY_DISABLED: "1", ...options.env },
    // `next build` points these at its own distDir; the developer's copies stay as they were.
    preserve: ["next-env.d.ts", "tsconfig.json"],
    stamp: {
      file: `${distDir}/ui-testkit-build.json`,
      output: `${distDir}/BUILD_ID`,
      ignore: [`${distDir}/**`, ...NEXT_BUILD_IGNORE, ...(options.ignore ?? [])],
      envPrefixes: ["NEXT_PUBLIC_"],
      // What the config hands the server can be read at build time (rewrites, `distDir`), so it keys the build.
      envKeys: Object.keys(options.env ?? {}),
    },
    ...(options.timeout ? { timeout: options.timeout } : {}),
    ...(options.reuseExistingServer !== undefined
      ? { reuseExistingServer: options.reuseExistingServer }
      : {}),
  });
}

const SPECIAL_FILES =
  /^(page|layout|template|loading|error|not-found|default|route)\.(tsx|ts|jsx|js|mdx)$/;

/**
 * App Router files a URL path renders: the `page` it ends on and every `layout`, `template`, `loading`, `error` and
 * `not-found` above it, through route groups `(name)`, parallel slots `@slot` and dynamic segments `[id]`,
 * `[...all]`, `[[...all]]`. Paths come back relative to the manifest root.
 */
export function nextRouteSources(appDir: string): RouteSourceResolver {
  return (route, root) => {
    const base = path.resolve(root, appDir);
    if (!existsSync(base)) return [];
    const segments = route.split("/").filter(Boolean);
    const found = new Set<string>();
    const walk = (dir: string, rest: string[], chain: string[]): void => {
      const entries = readdirSync(dir, { withFileTypes: true });
      const here = entries.filter((entry) => entry.isFile() && SPECIAL_FILES.test(entry.name));
      const layouts = here
        .filter((entry) => !/^(page|route|default)\./.test(entry.name))
        .map((entry) => path.join(dir, entry.name));
      const nextChain = [...chain, ...layouts];
      if (rest.length === 0) {
        const pages = here.filter((entry) => /^(page|route)\./.test(entry.name));
        if (pages.length > 0) {
          for (const file of [...nextChain, ...pages.map((entry) => path.join(dir, entry.name))])
            found.add(file);
        }
      }
      // A static segment wins over a dynamic sibling, as Next routes it.
      const exact =
        rest.length > 0 && entries.some((entry) => entry.isDirectory() && entry.name === rest[0]);
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const name = entry.name;
        const child = path.join(dir, name);
        if (/^\(.+\)$/.test(name) || name.startsWith("@")) walk(child, rest, nextChain);
        else if (rest.length === 0) {
          if (/^\[\[\.\.\..+\]\]$/.test(name)) walk(child, [], nextChain);
        } else if (name === rest[0]) walk(child, rest.slice(1), nextChain);
        else if (exact) continue;
        else if (/^\[\[?\.\.\..+\]\]?$/.test(name)) walk(child, [], nextChain);
        else if (/^\[.+\]$/.test(name)) walk(child, rest.slice(1), nextChain);
      }
    };
    walk(base, segments, []);
    return [...found].map((file) => relativePosix(root, file)).sort();
  };
}
