#!/usr/bin/env node
// Runs the generator's command (`src/cli/main.ts`), its TypeScript read as it
// is. Behind a proxy it runs in a second process: Node reads the proxy's
// address (HTTPS_PROXY) only when told to as it starts.

import { spawnSync } from "node:child_process";
import { register } from "tsx/esm/api";

const { env } = process;
if ((env.HTTPS_PROXY || env.https_proxy || env.HTTP_PROXY || env.http_proxy) && !env.NODE_USE_ENV_PROXY) {
  const past = [env.NO_PROXY ?? env.no_proxy, "localhost", "127.0.0.1"].filter(Boolean).join(",");
  const { status } = spawnSync(process.execPath, process.argv.slice(1), {
    stdio: "inherit", env: { ...env, NODE_USE_ENV_PROXY: "1", NODE_NO_WARNINGS: "1", NO_PROXY: past, no_proxy: past },
  });
  process.exit(status ?? 1);
}
register();
const { main } = await import("../src/cli/main.ts");
await main(process.argv.slice(2));
