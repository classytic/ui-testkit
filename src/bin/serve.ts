/** The `productionServer` process: `UI_TESTKIT_SERVE` names the build and the server (serve-runtime.ts). */
import { SERVE_SPEC_ENV, type ServeSpec } from "../serve.js";
import { serve } from "../serve-runtime.js";

const raw = process.env[SERVE_SPEC_ENV];
if (!raw) {
  process.stderr.write(
    `[ui-testkit] serve: ${SERVE_SPEC_ENV} is not set; use productionServer() in the config\n`,
  );
  process.exit(2);
}
process.exit(await serve(JSON.parse(raw) as ServeSpec, process.cwd()));
