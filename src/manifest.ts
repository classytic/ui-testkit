import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { matchesGlob, relativePosix, toPosix } from "./paths.js";

/**
 * What a browser spec covers, so a runner can select specs by the paths a change touched. Derived: the routes a spec
 * opens with a literal `goto("/...")`, the app files those routes render (through a router's resolver), and the
 * local import closure of both the spec and those files. Declared: `// @covers <glob> ...` lines in the spec.
 */
export interface SpecManifestOptions {
  /** How a route maps to source files; `"next"` reads the App Router under `appDir`. Default: none. */
  router?: "next" | "none";
  /** The App Router directory, relative to the config. Default: `app`, else `src/app`. */
  appDir?: string;
  /** Globs relative to the config whose change selects every spec (the config, shared fixtures, the lockfile). */
  shared?: string[];
}

export interface SpecEntry {
  /** The spec file, relative to the manifest root. */
  file: string;
  /** Routes the spec opens. */
  routes: string[];
  /** App files the spec reaches: its routes' files, the app modules it imports, and their import closure. */
  sources: string[];
  /** Test-side files the spec imports (fixtures, cases, helpers). */
  helpers: string[];
  /** Globs the spec declares with `@covers`. */
  covers: string[];
}

export interface SpecManifest {
  version: 1;
  app: string;
  /** The directory every path in the manifest is relative to: the config file's. */
  root: string;
  config: string;
  testDir: string;
  shared: string[];
  specs: SpecEntry[];
}

export interface SpecSelection {
  /** Every spec runs: a shared path changed. */
  all: boolean;
  specs: string[];
  /** Each selected spec, or `*`, with the changed path that selected it. */
  reasons: Record<string, string>;
}

/** The files a route renders, relative to the manifest root. */
export type RouteSourceResolver = (route: string, root: string) => string[];

/** Always shared: the config, the package manifest and lockfiles. */
const DEFAULT_SHARED = [
  "playwright.config.{ts,mts,js,mjs}",
  "package.json",
  "pnpm-lock.yaml",
  "package-lock.json",
];

const SOURCE_EXTENSIONS = [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"];
const MAX_CLOSURE = 5_000;

/** A template expression in a route: a segment no static directory is named, so it reaches the dynamic one. */
const ROUTE_PARAM = ":param";

/** Routes opened by a literal `goto("/path")`: query and hash dropped, `${...}` read as a dynamic segment. @internal */
export function routesOf(text: string): string[] {
  const routes = new Set<string>();
  for (const match of text.matchAll(/\bgoto\(\s*(["'`])(\/[^"'`]*)\1/g)) {
    const route = match[2]!
      .replace(/\$\{[^}]*\}/g, ROUTE_PARAM)
      .split(/[?#]/)[0]!
      .replace(/(.)\/+$/, "$1");
    routes.add(route || "/");
  }
  return [...routes].sort();
}

/** Globs a spec declares: every token after `@covers` on a comment line. @internal */
export function declaredCovers(text: string): string[] {
  const covers = new Set<string>();
  for (const match of text.matchAll(/^\s*(?:\/\/|\*)\s*@covers\s+(.+)$/gm)) {
    for (const glob of match[1]!.trim().split(/\s+/)) covers.add(glob);
  }
  return [...covers].sort();
}

/** Runtime module specifiers a file imports; `import type` / `export type` are gone at runtime and left out. @internal */
export function importSpecifiers(text: string): string[] {
  const out = new Set<string>();
  const code = text.replace(/^\s*(?:import|export)\s+type\s[^;]*?from\s*["'][^"']+["'];?/gm, "");
  for (const match of code.matchAll(
    /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\(\s*)["']([^"']+)["']/g,
  )) {
    out.add(match[1]!);
  }
  return [...out];
}

interface ResolveOptions {
  /** `tsconfig` `paths` aliases with one trailing `*`, as `{ "@/*": ["./src/*"] }`, relative to `baseDir`. */
  aliases?: Record<string, string[]>;
  baseDir?: string;
}

/** The local file an import names, or null for a package (or anything that does not resolve). */
function resolveImport(
  from: string,
  specifier: string,
  options: ResolveOptions = {},
): string | null {
  let bases: string[] = [];
  if (specifier.startsWith(".")) bases = [path.resolve(path.dirname(from), specifier)];
  else if (options.aliases) {
    for (const [alias, targets] of Object.entries(options.aliases)) {
      const prefix = alias.replace(/\*$/, "");
      if (alias.endsWith("*") ? !specifier.startsWith(prefix) : specifier !== alias) continue;
      const rest = specifier.slice(prefix.length);
      bases = targets.map((target) =>
        path.resolve(options.baseDir ?? ".", target.replace(/\*$/, rest)),
      );
      break;
    }
  }
  for (const base of bases) {
    const candidates = [
      base,
      ...SOURCE_EXTENSIONS.map((ext) => base + ext),
      ...(/\.(m|c)?js$/.test(base)
        ? SOURCE_EXTENSIONS.map((ext) => base.replace(/\.(m|c)?js$/, ext))
        : []),
      ...SOURCE_EXTENSIONS.map((ext) => path.join(base, `index${ext}`)),
    ];
    const hit = candidates.find((file) => existsSync(file) && statSync(file).isFile());
    if (hit) return hit;
  }
  return null;
}

/** JSON with comments and trailing commas as plain JSON; a `/*` or `//` inside a string (`"**\/*.ts"`) is text. */
function jsonc(text: string): string {
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const char = text[i]!;
    if (char === '"') {
      const start = i;
      for (i++; i < text.length && text[i] !== '"'; i++) if (text[i] === "\\") i++;
      out += text.slice(start, i + 1);
    } else if (char === "/" && text[i + 1] === "/") {
      while (i < text.length && text[i] !== "\n") i++;
      out += "\n";
    } else if (char === "/" && text[i + 1] === "*") {
      const end = text.indexOf("*/", i + 2);
      i = end === -1 ? text.length : end + 1;
    } else out += char;
  }
  return out.replace(/,(\s*[}\]])/g, "$1");
}

/** The `paths` aliases of the `tsconfig.json` in `root` (comments allowed), resolved against its baseUrl. */
function tsconfigAliases(root: string): ResolveOptions {
  const file = path.join(root, "tsconfig.json");
  if (!existsSync(file)) return {};
  try {
    const text = jsonc(readFileSync(file, "utf8"));
    const options = (
      JSON.parse(text) as {
        compilerOptions?: { paths?: Record<string, string[]>; baseUrl?: string };
      }
    ).compilerOptions;
    if (!options?.paths) return {};
    return { aliases: options.paths, baseDir: path.resolve(root, options.baseUrl ?? ".") };
  } catch {
    return {};
  }
}

/** `files` and every local module they import, directly or through others. */
function importClosure(files: string[], options: ResolveOptions = {}): string[] {
  const seen = new Set<string>();
  const queue = [...files];
  while (queue.length > 0 && seen.size < MAX_CLOSURE) {
    const file = queue.pop()!;
    if (seen.has(file) || !existsSync(file)) continue;
    seen.add(file);
    if (!SOURCE_EXTENSIONS.includes(path.extname(file))) continue;
    for (const specifier of importSpecifiers(readFileSync(file, "utf8"))) {
      const target = resolveImport(file, specifier, options);
      if (target && !target.includes(`${path.sep}node_modules${path.sep}`)) queue.push(target);
    }
  }
  return [...seen];
}

export interface BuildSpecManifestInput {
  app: string;
  /** The config file's directory; every manifest path is relative to it. */
  root: string;
  config: string;
  testDir: string;
  /** Absolute spec file paths. */
  specFiles: string[];
  options?: SpecManifestOptions;
  /** Route → files; `nextRouteSources` from `@classytic/ui-testkit/next` for a Next.js app. */
  resolveRoute?: RouteSourceResolver;
}

export function buildSpecManifest(input: BuildSpecManifestInput): SpecManifest {
  const root = path.resolve(input.root);
  const testDir = path.resolve(root, input.testDir);
  const aliases = tsconfigAliases(root);
  const inTests = (file: string) => !path.relative(testDir, file).startsWith("..");
  const rel = (file: string) => relativePosix(root, file);
  const specs = [...input.specFiles].sort().map((specFile): SpecEntry => {
    const text = readFileSync(specFile, "utf8");
    const routes = routesOf(text);
    const closure = importClosure([specFile], aliases).filter((file) => file !== specFile);
    const helpers = closure.filter(inTests);
    const helperRoutes = helpers.flatMap((helper) => routesOf(readFileSync(helper, "utf8")));
    const allRoutes = [...new Set([...routes, ...helperRoutes])].sort();
    const routeFiles = input.resolveRoute
      ? allRoutes
          .flatMap((route) => input.resolveRoute!(route, root))
          .map((file) => path.resolve(root, file))
      : [];
    const sources = importClosure(
      [...closure.filter((file) => !inTests(file)), ...routeFiles],
      aliases,
    ).filter((file) => !inTests(file));
    return {
      file: rel(specFile),
      routes: allRoutes,
      sources: [...new Set(sources.map(rel))].sort(),
      helpers: helpers.map(rel).sort(),
      covers: declaredCovers(text),
    };
  });
  return {
    version: 1,
    app: input.app,
    root: toPosix(root),
    config: rel(input.config),
    testDir: rel(testDir),
    shared: [...DEFAULT_SHARED, ...(input.options?.shared ?? [])],
    specs,
  };
}

/**
 * The specs a change reaches. `changed` paths are absolute or relative to the manifest root. A shared path selects
 * every spec; a spec, a helper it imports, a source it reaches or a glob it declares selects that spec.
 */
export function selectSpecs(manifest: SpecManifest, changed: string[]): SpecSelection {
  const root = manifest.root;
  const paths = changed.map((file) => relativePosix(root, file));
  const shared = paths.find((file) => manifest.shared.some((glob) => matchesGlob(file, glob)));
  if (shared)
    return { all: true, specs: manifest.specs.map((spec) => spec.file), reasons: { "*": shared } };
  const reasons: Record<string, string> = {};
  for (const spec of manifest.specs) {
    const hit = paths.find(
      (file) =>
        file === spec.file ||
        spec.helpers.includes(file) ||
        spec.sources.includes(file) ||
        spec.covers.some((glob) => matchesGlob(file, glob)),
    );
    if (hit) reasons[spec.file] = hit;
  }
  return { all: false, specs: Object.keys(reasons).sort(), reasons };
}
