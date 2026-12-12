import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import {
  buildSpecManifest,
  type SpecManifest,
  type SpecManifestOptions,
  type SpecSelection,
  selectSpecs,
} from "./manifest.js";
import { nextRouteSources } from "./next.js";
import { matchesGlob, relativePosix } from "./paths.js";
import { LISTING_ENV } from "./projects.js";

interface ListReport {
  config: {
    configFile?: string;
    rootDir: string;
    metadata?: { appName?: string; uiTestkit?: { specs?: SpecManifestOptions } };
  };
  suites: { file: string }[];
  errors?: { message?: string }[];
}

export const SPECS_USAGE =
  "usage: ui-testkit specs [--config <file>] [--changed <path>...] [--json] [--write [file]] [--app-root <dir>] [--project <name>...]";

/** Where `check` reads an app's spec list (commerce `scripts/lib/browser-specs.mjs`), relative to the app root. */
const SPEC_LIST = "tests/generated/browser-specs.json";

export interface SpecsArgs {
  config?: string;
  changed?: string[];
  json: boolean;
  /** Write the spec list for `check`; the file is relative to the app root. */
  write?: string;
  /** The app the specs exercise, when they live beside it (a separate test package). Default: the config's directory. */
  appRoot?: string;
  /** Projects the run command names. */
  projects?: string[];
}

export function parseSpecsArgs(argv: string[]): SpecsArgs | null {
  const [command, ...rest] = argv;
  if (command !== "specs") return null;
  const args: SpecsArgs = { json: false };
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i]!;
    if (arg === "--json") args.json = true;
    else if (arg === "--config" && rest[i + 1]) args.config = rest[++i];
    else if (arg === "--app-root" && rest[i + 1]) args.appRoot = rest[++i];
    else if (arg === "--project" && rest[i + 1])
      args.projects = [...(args.projects ?? []), rest[++i]!];
    else if (arg === "--write")
      args.write =
        rest[i + 1] !== undefined && !rest[i + 1]!.startsWith("--") ? rest[++i] : SPEC_LIST;
    else if (arg === "--changed") {
      args.changed = [];
      while (rest[i + 1] !== undefined && !rest[i + 1]!.startsWith("--"))
        args.changed.push(rest[++i]!);
    } else return null;
  }
  return args;
}

/** Playwright's own list of the config's specs (`--list --reporter=json`): no server starts, no test runs. */
function listSpecs(cwd: string, config: string | undefined, projects: string[] = []): ListReport {
  const cli = createRequire(path.join(cwd, "package.json")).resolve("@playwright/test/cli");
  const args = [
    cli,
    "test",
    "--list",
    "--reporter=json",
    ...(config ? ["--config", config] : []),
    ...projects.map((project) => `--project=${project}`),
  ];
  const result = spawnSync(process.execPath, args, {
    cwd,
    env: { ...process.env, [LISTING_ENV]: "1" },
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
  });
  const start = result.stdout.indexOf("{");
  if (start === -1)
    throw new Error(
      `playwright --list printed no report (exit ${result.status}):\n${result.stderr}`,
    );
  const report = JSON.parse(result.stdout.slice(start)) as ListReport;
  if (report.errors?.length)
    throw new Error(report.errors.map((error) => error.message).join("\n"));
  return report;
}

/** The app's spec manifest, from Playwright's list for the config in `cwd`. */
/** The projects, when named, limit the manifest to the specs they run. */
function specManifestFor(cwd: string, config?: string, projects?: string[]): SpecManifest {
  const report = listSpecs(cwd, config, projects);
  const configFile =
    report.config.configFile ?? path.resolve(cwd, config ?? "playwright.config.ts");
  const root = path.dirname(configFile);
  const options = report.config.metadata?.uiTestkit?.specs ?? {};
  const appDir = options.appDir ?? (existsSync(path.join(root, "app")) ? "app" : "src/app");
  return buildSpecManifest({
    app: report.config.metadata?.appName ?? path.basename(root),
    root,
    config: configFile,
    testDir: report.config.rootDir,
    specFiles: [
      ...new Set(report.suites.map((suite) => path.resolve(report.config.rootDir, suite.file))),
    ],
    options,
    ...(options.router === "next" ? { resolveRoute: nextRouteSources(appDir) } : {}),
  });
}

/** `ui-testkit specs`: the manifest, or with `--changed` the selection, as text or JSON. */
/** What `check` reads: each spec with the app-relative paths and prefixes (`dir/`) that select it, and the run. */
interface BrowserSpecList {
  app: string;
  run: { cmd: string; args: string[] };
  specs: { file: string; covers: string[] }[];
}

/**
 * The manifest as `check`'s spec list, every path relative to `appRoot`. A glob becomes the directory before its first
 * wildcard (`src/styles/**` -> `src/styles/`); a name glob at the root becomes the files it matches there. Shared paths
 * cover every spec. @internal
 */
function browserSpecList(
  manifest: SpecManifest,
  options: { appRoot: string; playwrightCli: string; projects?: string[] },
): BrowserSpecList {
  const rebase = (file: string) =>
    relativePosix(options.appRoot, path.resolve(manifest.root, file));
  const expand = (glob: string): string[] => {
    const wild = glob.search(/[*?{]/);
    if (wild === -1) return [glob];
    const head = glob.slice(0, wild);
    const dir = head.includes("/") ? head.slice(0, head.lastIndexOf("/") + 1) : "";
    if (dir) return [dir];
    const root = path.resolve(manifest.root);
    return readdirSync(root).filter((name) => matchesGlob(name, glob));
  };
  const shared = manifest.shared.flatMap(expand);
  return {
    app: manifest.app,
    run: {
      cmd: "node",
      args: [
        relativePosix(options.appRoot, options.playwrightCli),
        "test",
        "--config",
        rebase(manifest.config),
        ...(options.projects ?? []).map((project) => `--project=${project}`),
      ],
    },
    specs: manifest.specs.map((spec) => ({
      file: rebase(spec.file),
      covers: [
        ...new Set(
          [...spec.sources, ...spec.helpers, ...spec.covers.flatMap(expand), ...shared].map(
            (file) => {
              const rebased = rebase(file);
              return file.endsWith("/") ? `${rebased}/` : rebased;
            },
          ),
        ),
      ].sort(),
    })),
  };
}

export function runSpecsCommand(args: SpecsArgs, cwd: string): { code: number; out: string } {
  let manifest: SpecManifest;
  try {
    manifest = specManifestFor(cwd, args.config, args.projects);
  } catch (error) {
    return { code: 1, out: `ui-testkit specs: ${(error as Error).message}` };
  }
  if (args.write !== undefined) {
    const appRoot = path.resolve(cwd, args.appRoot ?? path.relative(cwd, manifest.root));
    const playwrightCli = createRequire(path.join(cwd, "package.json")).resolve(
      "@playwright/test/cli",
    );
    const list = browserSpecList(manifest, {
      appRoot,
      playwrightCli,
      ...(args.projects ? { projects: args.projects } : {}),
    });
    const file = path.resolve(appRoot, args.write);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, `${JSON.stringify(list, null, 2)}\n`);
    return { code: 0, out: `wrote ${list.specs.length} specs to ${file}` };
  }
  if (args.changed) {
    const selection: SpecSelection = selectSpecs(manifest, args.changed);
    if (args.json)
      return {
        code: 0,
        out: JSON.stringify({ app: manifest.app, root: manifest.root, ...selection }, null, 2),
      };
    const head = selection.all
      ? `every spec (${selection.reasons["*"]} is shared)`
      : `${selection.specs.length} of ${manifest.specs.length} specs`;
    const lines = selection.specs.map(
      (spec) => `  ${spec}${selection.all ? "" : `  <- ${selection.reasons[spec]}`}`,
    );
    return { code: 0, out: [head, ...lines].join("\n") };
  }
  if (args.json) return { code: 0, out: JSON.stringify(manifest, null, 2) };
  const lines = manifest.specs.map(
    (spec) =>
      `  ${spec.file}: ${spec.routes.length} routes, ${spec.sources.length} sources, ${spec.helpers.length} helpers, ${spec.covers.length} declared`,
  );
  return {
    code: 0,
    out: [`${manifest.app}: ${manifest.specs.length} specs (root ${manifest.root})`, ...lines].join(
      "\n",
    ),
  };
}
