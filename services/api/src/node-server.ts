import { serve } from "@hono/node-server";
import { createApiApp } from "./app.js";
import { DEFAULT_LOCAL_CREDENTIALS, seedLocalEnvironment } from "./seed-local.js";

async function main() {
  const env: Record<string, string | undefined> = {
    ...process.env,
    DATA_STORE_DRIVER:
      process.env.DATA_STORE_DRIVER ||
      (process.env.FIRESTORE_EMULATOR_HOST ? "firestore" : "memory"),
    EMAIL_PROVIDER: process.env.EMAIL_PROVIDER || "mock",
    APP_ENV: process.env.APP_ENV || "local",
  };

  const { app, deps } = createApiApp({ env });

  if (deps.config.appEnv === "local" || deps.config.appEnv === "test") {
    await seedLocalEnvironment(deps, DEFAULT_LOCAL_CREDENTIALS);
    console.info(
      `[UCB API] Local seed ready (admin userId="${DEFAULT_LOCAL_CREDENTIALS.adminUserId}", driver="${deps.config.dataStoreDriver}", emailProvider="${deps.emailProvider.name}")`
    );
  }

  const port = deps.config.port;
  console.info(`[UCB API] Listening on http://127.0.0.1:${port}`);
  serve({
    fetch: app.fetch,
    port,
    hostname: "127.0.0.1",
  });
}

main().catch((err) => {
  console.error("[UCB API] Failed to start:", err);
  process.exit(1);
});
