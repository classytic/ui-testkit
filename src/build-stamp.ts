import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { findUp, matchesGlob, toPosix } from "./paths.js";

/** What a production build depends on; any change to it makes the build stale. */
export interface BuildStampInput {
  /** The app directory the build runs in. */
  cwd: string;
  /** Files and directories, relative to `cwd`, whose content enters the key. */
  inputs: string[];
  /** Globs, relative to `cwd`, left out of the inputs (build output, reports, the specs). */
  ignore: string[];
  /** The build command line. */
  command: string[];
  /** Environment values baked into the build. */
  env: Record<string, string>;
  /** Package-name prefixes whose installed `dist/` enters the key by size and time (local builds synced in). */
  watchDist: string[];
}

export interface BuildStamp {
  key: string;
  files: number;
  builtAt?: string;
  buildSeconds?: number;
}

/** Always left out: dependencies, VCS data and Playwright's own output. */
const ALWAYS_IGNORED = [
  "**/node_modules/**",
  "**/.git/**",
  "**/test-results/**",
  "**/playwright-report/**",
  "**/blob-report/**",
  "**/playwright/.auth/**",
  "**/*.tsbuildinfo",
];

const LOCKFILES = ["pnpm-lock.yaml", "package-lock.json", "yarn.lock", "bun.lock"];
const SMALL_FILE = 1024 * 1024;
const MAX_FILES = 50_000;

/**
 * The build key: the content of every input file (a file over 1 MB by size and time), the lockfile, each declared
 * dependency's installed manifest, the `dist/` of watched packages, the command line and the baked environment.
 * Throws past 50,000 input files: an input that large is a missing ignore, not an app.
 */
export function buildKey(input: BuildStampInput): BuildStamp {
  const hash = createHash("sha256");
  const ignore = [...ALWAYS_IGNORED, ...input.ignore];
  let files = 0;
  const visit = (absolute: string, relative: string) => {
    if (
      relative &&
      ignore.some((glob) => matchesGlob(relative, glob) || matchesGlob(`${relative}/`, glob))
    )
      return;
    let stat: ReturnType<typeof statSync>;
    try {
      stat = statSync(absolute);
    } catch {
      return;
    }
    if (stat.isDirectory()) {
      for (const name of readdirSync(absolute).sort()) {
        visit(path.join(absolute, name), relative ? `${relative}/${name}` : name);
      }
      return;
    }
    if (!stat.isFile()) return;
    if (++files > MAX_FILES)
      throw new Error(`Build inputs exceed ${MAX_FILES} files under ${input.cwd}; add an ignore`);
    hash.update(`f:${relative}\0`);
    if (stat.size <= SMALL_FILE) hash.update(readFileSync(absolute));
    else hash.update(`${stat.size}:${stat.mtimeMs}`);
  };
  for (const entry of [...input.inputs].sort()) {
    visit(path.resolve(input.cwd, entry), toPosix(path.normalize(entry)).replace(/^\.\/?$/, ""));
  }
  const lockfile = LOCKFILES.map((name) => findUp(input.cwd, name)).find(Boolean);
  if (lockfile) hash.update(`lock\0`).update(readFileSync(lockfile));
  for (const dir of installedDependencyDirs(input.cwd)) {
    hash.update(`dep:${toPosix(dir.name)}\0`);
    const manifest = path.join(dir.path, "package.json");
    if (existsSync(manifest)) hash.update(readFileSync(manifest));
    if (input.watchDist.some((prefix) => dir.name.startsWith(prefix)))
      hashTree(hash, path.join(dir.path, "dist"));
  }
  hash.update(`cmd:${JSON.stringify(input.command)}\0`);
  for (const key of Object.keys(input.env).sort()) hash.update(`env:${key}=${input.env[key]}\0`);
  return { key: hash.digest("hex").slice(0, 32), files };
}

/** Every dependency `package.json` declares, at its installed location; a missing one is left out. */
function installedDependencyDirs(cwd: string): { name: string; path: string }[] {
  const manifestPath = path.join(cwd, "package.json");
  if (!existsSync(manifestPath)) return [];
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as Record<string, unknown>;
  const names = new Set<string>();
  for (const field of ["dependencies", "devDependencies", "optionalDependencies"]) {
    const block = manifest[field];
    if (block && typeof block === "object") for (const name of Object.keys(block)) names.add(name);
  }
  const out: { name: string; path: string }[] = [];
  for (const name of [...names].sort()) {
    const installed = path.join(cwd, "node_modules", name);
    if (!existsSync(installed)) continue;
    out.push({ name, path: realpathSync(installed) });
  }
  return out;
}

function hashTree(hash: ReturnType<typeof createHash>, root: string): void {
  if (!existsSync(root)) return;
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
      a.name.localeCompare(b.name),
    )) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile()) {
        const stat = statSync(full);
        hash.update(`${entry.name}:${stat.size}:${stat.mtimeMs}\0`);
      }
    }
  };
  walk(root);
}

export function readStamp(file: string): BuildStamp | null {
  if (!existsSync(file)) return null;
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8")) as Partial<BuildStamp>;
    return typeof parsed.key === "string" ? (parsed as BuildStamp) : null;
  } catch {
    return null;
  }
}

export function writeStamp(file: string, stamp: BuildStamp): void {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(stamp, null, 2)}\n`);
}
