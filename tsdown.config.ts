import { defineConfig } from "tsdown";

export default defineConfig({
  entry: {
    index: "./src/index.ts",
    auth: "./src/auth.ts",
    fixtures: "./src/fixtures.ts",
    identity: "./src/identity.ts",
    next: "./src/next.ts",
    cli: "./src/cli.ts",
    // Run by path from the config's webServer entries (`nodeCommand`), beside the module that names them.
    serve: "./src/bin/serve.ts",
    "lock-holder": "./src/bin/lock-holder.ts",
  },
  format: "esm",
  target: "node22",
  dts: true,
  clean: true,
  shims: false,
  deps: {
    neverBundle: ["@playwright/test"],
  },
});
