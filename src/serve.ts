import { fileURLToPath } from "node:url";
import type { PlaywrightTestConfig } from "@playwright/test";

type ElementOf<T> = T extends readonly (infer Entry)[] ? Entry : T;
/** One entry of Playwright's `webServer`. */
export type UIWebServer = ElementOf<NonNullable<PlaywrightTestConfig["webServer"]>>;

/** A command: an executable on PATH (`command`), or a package bin run with this Node (`module`, resolved from the app). */
export type CommandLine =
  | { command: string; args?: string[]; module?: never }
  | { module: string; args?: string[]; command?: never };

export interface BuildStampOptions {
  /** The stamp file, relative to the app; written after a build succeeds. */
  file: string;
  /** A file the build writes; a missing one makes the build stale whatever the stamp says. */
  output?: string;
  /** Files and directories, relative to the app, whose content enters the key. Default: the whole app. */
  inputs?: string[];
  /** Globs relative to the app left out of the key (build output, the specs, reports). */
  ignore?: string[];
  /** Environment-variable prefixes whose values are baked into the build. */
  envPrefixes?: string[];
  /** Environment variables, by name, whose values are baked into the build (read at build time, as rewrites are). */
  envKeys?: string[];
  /** Package-name prefixes whose installed `dist/` enters the key. Default: `@classytic/`, `@spinekit/`. */
  watchDist?: string[];
}

export interface ProductionServerOptions {
  /** The server's name in Playwright's output. */
  name: string;
  /** The app directory, relative to the config file. Default: the config's directory. */
  cwd?: string;
  /** The build, run once per test run and skipped while the stamp matches. */
  build: CommandLine;
  /** The server over the build; it runs for the whole test run. */
  start: CommandLine;
  /** The URL that answers once the server is up. */
  url: string;
  stamp: BuildStampOptions;
  /** Files, relative to the app, the build rewrites but the developer owns; put back as they were after it. */
  preserve?: string[];
  env?: Record<string, string>;
  /** Milliseconds for the build and the start together. Default: 10 minutes. */
  timeout?: number;
  /** Reuse a server already on `url`. Default: `UI_TEST_SERVED=1`, set by a runner that serves the build itself. */
  reuseExistingServer?: boolean;
}

/** What the serve runtime reads from `UI_TESTKIT_SERVE`. */
export interface ServeSpec {
  name: string;
  build: CommandLine;
  start: CommandLine;
  stamp: Required<Omit<BuildStampOptions, "output">> & { output: string | null };
  preserve: string[];
}

export const SERVE_SPEC_ENV = "UI_TESTKIT_SERVE";
/** The Playwright runner's pid: a helper process exits when it is gone, so a killed run leaves no server behind. */
export const RUNNER_PID_ENV = "UI_TEST_RUNNER_PID";
const DEFAULT_WATCH_DIST = ["@classytic/", "@spinekit/"];

/** The Node command line that runs one of this package's bins, quoted for Playwright's shell. */
export function nodeCommand(bin: string): string {
  const script = fileURLToPath(new URL(`./${bin}.mjs`, import.meta.url));
  return `${JSON.stringify(process.execPath)} ${JSON.stringify(script)}`;
}

/**
 * A `webServer` entry that builds the app for production once per run, unless the build stamp still matches its
 * inputs, then serves that build. Never a dev server: a built page loads a few bundled files instead of compiling
 * hundreds of modules on first request.
 */
export function productionServer(options: ProductionServerOptions): UIWebServer {
  const spec: ServeSpec = {
    name: options.name,
    build: options.build,
    start: options.start,
    preserve: options.preserve ?? [],
    stamp: {
      file: options.stamp.file,
      output: options.stamp.output ?? null,
      inputs: options.stamp.inputs ?? ["."],
      ignore: options.stamp.ignore ?? [],
      envPrefixes: options.stamp.envPrefixes ?? [],
      envKeys: options.stamp.envKeys ?? [],
      watchDist: options.stamp.watchDist ?? DEFAULT_WATCH_DIST,
    },
  };
  return {
    name: options.name,
    command: nodeCommand("serve"),
    ...(options.cwd ? { cwd: options.cwd } : {}),
    url: options.url,
    timeout: options.timeout ?? 10 * 60_000,
    reuseExistingServer: options.reuseExistingServer ?? process.env.UI_TEST_SERVED === "1",
    stdout: "ignore",
    stderr: "pipe",
    gracefulShutdown: { signal: "SIGTERM", timeout: 5_000 },
    env: {
      ...options.env,
      [SERVE_SPEC_ENV]: JSON.stringify(spec),
      [RUNNER_PID_ENV]: String(process.pid),
    },
  };
}
