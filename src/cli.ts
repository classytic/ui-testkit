#!/usr/bin/env node
/**
 * ui-testkit specs [--config <file>] [--changed <path>...] [--json]
 *   The app's spec manifest (each spec with the routes, sources, helpers and globs it covers), read from Playwright's
 *   own list for the config so `testDir`, `testMatch` and `testIgnore` apply; with `--changed`, the specs those paths
 *   select. Run in the app's directory. Exit: 0 ok, 1 Playwright could not list the specs, 2 usage.
 */
import { parseSpecsArgs, runSpecsCommand, SPECS_USAGE } from "./specs-command.js";

const args = parseSpecsArgs(process.argv.slice(2));
if (!args) {
  console.error(SPECS_USAGE);
  process.exit(2);
}
const result = runSpecsCommand(args, process.cwd());
(result.code === 0 ? console.log : console.error)(result.out);
process.exit(result.code);
