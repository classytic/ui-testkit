# @classytic/ui-testkit

Shared Playwright infrastructure for Classytic web applications. The core owns runner defaults,
browser diagnostics, generated auth-state helpers, collision-safe test identities, the
production-build server, the machine test lock and the spec manifest. Product journeys and seed
data stay inside each application. The root is framework-independent; Next.js helpers are on
`@classytic/ui-testkit/next`.

```ts
// playwright.config.ts
import { defineUITestConfig } from "@classytic/ui-testkit";
import { nextProductionServer } from "@classytic/ui-testkit/next";

const port = 3150;
export default defineUITestConfig({
  appName: "my-app",
  testDir: "./tests/e2e",
  baseURL: `http://127.0.0.1:${port}`,
  webServer: nextProductionServer({ port, env: { NEXT_PUBLIC_API_URL: "http://127.0.0.1:4100" } }),
  specs: { router: "next" },
});
```

```ts
// tests/e2e/support/test.ts
export { expect, test } from "@classytic/ui-testkit/fixtures";
```

## Production build, once per run

`nextProductionServer` (or `productionServer` for any build and start command) runs `next build`,
then `next start`, never `next dev`. The build is skipped while its key matches: the content of the
app's files (specs, reports and Next's output left out), the lockfile, each declared dependency's
installed manifest, the installed `dist/` of `@classytic/*` and `@spinekit/*` packages, the build
command and every `NEXT_PUBLIC_*` value. `UI_TEST_REBUILD=1` builds anyway; `UI_TEST_SERVED=1`
reuses a server already on the URL.

## Machine test lock

`defineUITestConfig` puts a `test-lock` entry first in `webServer`: Playwright starts servers before
global setup, so the lease is held before the build. It waits in line at `lock.weight` (default 2;
local runs use that many workers), heartbeats, and releases when the run ends. The lock library is
found through `UI_TEST_LOCK_LIB`, else `COMMERCE_WORKSPACE`, else the nearest ancestor holding
`scripts/lib/test-lock.mjs`; a live `COMMERCE_TEST_LEASE` from an outer runner is used as it is.
Outside a workspace no lock is taken. `lock: false` turns it off.

## Spec manifest

```sh
npx ui-testkit specs --json                              # every spec and what it covers
npx ui-testkit specs --changed src/app/orders/page.tsx   # the specs a change selects
npx ui-testkit specs --write --project ui                # tests/generated/browser-specs.json for a runner
```

Each spec maps to the routes it opens with a literal `goto("/path")`, the App Router files those
routes render (`specs.router: "next"`), the local import closure of both, the test helpers it
imports, and any `// @covers <glob>` comment lines. A path in `specs.shared`, the config, the
package manifest or the lockfile selects every spec.

`--write [file]` writes `{ app, run: { cmd, args }, specs: [{ file, covers }] }` (default
`tests/generated/browser-specs.json`), every path relative to the app root: `covers` holds paths
and directory prefixes (`dir/`), the run is Playwright with the config and any `--project`. Specs
kept beside the app they test name it with `--app-root <dir>`.

Generated state belongs under `playwright/.auth/` and must not be committed.
