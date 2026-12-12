const PROJECTS_ENV = "UI_TEST_PROJECTS";
/** Set by `ui-testkit specs` while Playwright lists the specs. */
export const LISTING_ENV = "UI_TESTKIT_LISTING";

/**
 * The projects the run names with `--project`, or null when it names none (every project runs). The runner records
 * its answer in `UI_TEST_PROJECTS`, so its workers, which load the config with their own argv, read the same set.
 * Use it to start only the servers the selected projects need.
 */
export function selectedProjects(
  argv: string[] = process.argv,
  env: NodeJS.ProcessEnv = process.env,
): string[] | null {
  const recorded = env[PROJECTS_ENV];
  if (recorded !== undefined) return recorded === "" ? null : recorded.split(",");
  const names: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg.startsWith("--project=")) names.push(arg.slice("--project=".length));
    else if (arg === "--project" && argv[i + 1] !== undefined) names.push(argv[++i]!);
  }
  env[PROJECTS_ENV] = names.join(",");
  return names.length > 0 ? names : null;
}

/** True while `ui-testkit specs` lists the specs: a config includes its on-demand projects so the manifest covers them. */
export function listingSpecs(env: NodeJS.ProcessEnv = process.env): boolean {
  return env[LISTING_ENV] === "1";
}
