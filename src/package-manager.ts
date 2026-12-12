import { existsSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";

/** How to run the repo's package manager: an executable, or a JS entry run with this Node. */
export interface PackageManagerCommand {
  name: "pnpm" | "npm" | "yarn" | "bun";
  file: string;
  args: string[];
}

const NAMES = ["pnpm", "npm", "yarn", "bun"] as const;
type Name = (typeof NAMES)[number];
const LOCKFILES: Record<string, Name> = {
  "pnpm-lock.yaml": "pnpm",
  "package-lock.json": "npm",
  "yarn.lock": "yarn",
  "bun.lock": "bun",
};

/** The package manager `cwd`'s repo declares: the nearest `packageManager` field, else the nearest lockfile. */
function declaredManager(cwd: string): { name: Name; source: string } | null {
  let dir = path.resolve(cwd);
  for (;;) {
    const manifest = path.join(dir, "package.json");
    if (existsSync(manifest)) {
      const field = (JSON.parse(readFileSync(manifest, "utf8")) as { packageManager?: unknown })
        .packageManager;
      const name = typeof field === "string" ? field.split("@")[0] : undefined;
      if (name && (NAMES as readonly string[]).includes(name))
        return { name: name as Name, source: manifest };
    }
    for (const [lockfile, name] of Object.entries(LOCKFILES)) {
      if (existsSync(path.join(dir, lockfile))) return { name, source: path.join(dir, lockfile) };
    }
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

/** The JS entry a global install keeps beside a shim: `<dir>/node_modules/<name>/bin/<name>.{cjs,mjs,js}`. */
function jsEntry(dir: string, name: Name): string | null {
  for (const ext of [".cjs", ".mjs", ".js"]) {
    const file = path.join(dir, "node_modules", name, "bin", `${name}${ext}`);
    if (existsSync(file)) return file;
  }
  return null;
}

/**
 * The command that runs the package manager the repo at `cwd` declares, found without `npm_execpath` (which only a
 * script started by a package manager has; a test lock, `check` or a direct `playwright test` start none): the
 * running manager's entry when `npm_execpath` names that same manager, else the manager on PATH (its JS entry beside a
 * Windows shim, or the executable itself), else the copy installed beside this Node. Never another manager in its
 * place: a pnpm repo with no pnpm found throws, naming what was searched.
 */
export function packageManagerCommand(
  cwd: string,
  env: NodeJS.ProcessEnv = process.env,
  nodeDir: string = path.dirname(process.execPath),
): PackageManagerCommand {
  const declared = declaredManager(cwd);
  if (!declared)
    throw new Error(
      `No packageManager field or lockfile above ${cwd}: cannot tell which package manager runs it`,
    );
  const { name } = declared;
  const running = env.npm_execpath;
  if (
    running &&
    path
      .basename(running)
      .replace(/\.(c|m)?js$/, "")
      .startsWith(name) &&
    existsSync(running)
  ) {
    return /\.(c|m)?js$/.test(running)
      ? { name, file: process.execPath, args: [running] }
      : { name, file: running, args: [] };
  }
  const windows = process.platform === "win32";
  const dirs = [...(env.PATH ?? env.Path ?? "").split(path.delimiter).filter(Boolean), nodeDir];
  for (const dir of dirs) {
    const entry = jsEntry(dir, name);
    if (entry) return { name, file: process.execPath, args: [entry] };
    for (const candidate of windows ? [`${name}.exe`] : [name]) {
      const file = path.join(dir, candidate);
      if (!existsSync(file)) continue;
      const real = realpathSync(file);
      return /\.(c|m)?js$/.test(real)
        ? { name, file: process.execPath, args: [real] }
        : { name, file: real, args: [] };
    }
  }
  throw new Error(
    `${name} (declared by ${declared.source}) was not found: npm_execpath names ${running ? path.basename(running) : "nothing"}, ` +
      `and no ${name} is on PATH or beside node (${nodeDir}). Install ${name}, or start the run through \`${name} run\`.`,
  );
}
