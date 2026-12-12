import { existsSync } from "node:fs";
import path from "node:path";

/** A path with forward slashes, the form every manifest and glob here uses. */
export function toPosix(file: string): string {
  return file.replace(/\\/g, "/");
}

/** `file` relative to `root`, in posix form (`../web/app/page.tsx` for a sibling app); absolute on another drive. */
export function relativePosix(root: string, file: string): string {
  const absolute = path.resolve(root, file);
  const relative = path.relative(root, absolute);
  return toPosix(path.isAbsolute(relative) ? absolute : relative);
}

const cache = new Map<string, RegExp>();

/**
 * A glob as a whole-path regular expression: `**` spans directories, `*` and `?` stay inside one, `{a,b}` is an
 * alternative. A glob with no slash matches the base name at any depth, as `.gitignore` reads it.
 */
function globToRegExp(glob: string): RegExp {
  const cached = cache.get(glob);
  if (cached) return cached;
  const source = toPosix(glob).replace(/^\.\//, "");
  const anyDepth = !source.includes("/");
  let out = "";
  for (let i = 0; i < source.length; i++) {
    const char = source[i]!;
    if (char === "*" && source[i + 1] === "*") {
      const slash = source[i + 2] === "/";
      out += slash ? "(?:.*/)?" : ".*";
      i += slash ? 2 : 1;
    } else if (char === "*") out += "[^/]*";
    else if (char === "?") out += "[^/]";
    else if (char === "{") {
      const end = source.indexOf("}", i);
      if (end === -1) out += "\\{";
      else {
        out += `(?:${source
          .slice(i + 1, end)
          .split(",")
          .map((part) => part.replace(/[.+^$()|[\]\\]/g, "\\$&").replace(/\*/g, "[^/]*"))
          .join("|")})`;
        i = end;
      }
    } else out += char.replace(/[.+^$()|[\]\\}]/g, "\\$&");
  }
  const regExp = new RegExp(`^${anyDepth ? "(?:.*/)?" : ""}${out}$`);
  cache.set(glob, regExp);
  return regExp;
}

export function matchesGlob(file: string, glob: string): boolean {
  return globToRegExp(glob).test(toPosix(file).replace(/^\.\//, ""));
}

/** The nearest ancestor of `start` (itself included) that holds `name`, or null. */
export function findUp(start: string, name: string, exists = existsSync): string | null {
  let dir = path.resolve(start);
  for (;;) {
    const candidate = path.join(dir, name);
    if (exists(candidate)) return candidate;
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}
