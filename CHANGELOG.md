# Changelog

## Unreleased

## 0.1.0 — 2026-12-12

- Built with tsdown 0.23 and TypeScript 7 (declarations keep their docblocks), tested on vitest 5; installs with pnpm; release notes come from changesets. Consumers: none to change.
- `productionServer()` and `@classytic/ui-testkit/next` `nextProductionServer()`: a `webServer` entry that builds once per run (skipped while a build key over the app's files, lockfile, installed dependencies and baked env matches; `UI_TEST_REBUILD=1` forces it) and serves the build, never a dev server. Consumers: replace a `next dev` webServer with `nextProductionServer({ port })` on a port apart from the dev port.
- `defineUITestConfig` takes the machine test lock as its first `webServer` (`lock: { weight }`, default 2, `false` for none; `testLockServer()`), before any build: the lock library is found through `UI_TEST_LOCK_LIB`, `COMMERCE_WORKSPACE` or the nearest `scripts/lib/test-lock.mjs`, an outer runner's live `COMMERCE_TEST_LEASE` is reused, and outside a workspace nothing is taken. Local runs use one worker per unit held. Consumers: pass `webServer` as before; set `lock: false` for a run that must not queue.
- Spec manifest: `defineUITestConfig({ specs: { router: "next", shared } })`, `buildSpecManifest()`, `selectSpecs()` and the `ui-testkit specs [--changed <path>...] [--json]` bin map each spec to the routes it opens, the app files those routes render with their import closure, its helpers and its `// @covers <glob>` lines. `--write` emits the list a runner reads (`tests/generated/browser-specs.json`: app-relative specs, covers as paths and `dir/` prefixes, the run command). Consumers: none required; a runner selects specs with the bin or the written list.
- `packageManagerCommand(cwd)`: the command that runs the package manager the repo declares (`packageManager`, else its lockfile), found without `npm_execpath`, which a run started by a test lock, `check` or `playwright test` lacks: on PATH, beside node, or the running one when it is the declared one; never npm in place of pnpm; a clear refusal when absent. Consumers: a spec setup that shells to `npm_execpath` calls this instead.
