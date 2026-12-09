import { buildRuntimeDeps, DEFAULT_LOCAL_CREDENTIALS, seedLocalEnvironment } from "@ucb/api";

async function main() {
  const deps = buildRuntimeDeps({
    env: {
      ...process.env,
      APP_ENV: process.env.APP_ENV || "local",
      DATA_STORE_DRIVER: process.env.FIRESTORE_EMULATOR_HOST ? "firestore" : "memory",
    },
  });
  const res = await seedLocalEnvironment(deps, DEFAULT_LOCAL_CREDENTIALS);
  console.info("Seed completed:", res);
}

main().catch((err) => {
  console.error("Seed failed:", err);
  process.exit(1);
});
