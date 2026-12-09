import { buildRuntimeDeps, seedLocalEnvironment } from "@ucb/api";

/**
 * Bootstrap the first administrator account and system apps against
 * Firebase Emulator OR real Firebase Spark project (configured via .env).
 */
async function main() {
  const adminUserId = process.env.ADMIN_USER_ID || "admin";
  const adminEmail = process.env.ADMIN_EMAIL;
  const adminPassword = process.env.ADMIN_INITIAL_PASSWORD;

  if (!adminEmail || !adminPassword || adminPassword.includes("REPLACE_WITH")) {
    console.error(
      "ERROR: Set real ADMIN_EMAIL and ADMIN_INITIAL_PASSWORD (>=10 chars) in environment before running bootstrap-admin."
    );
    process.exit(1);
  }

  const deps = buildRuntimeDeps({ env: process.env });
  const result = await seedLocalEnvironment(deps, {
    adminUserId,
    adminEmail,
    adminVerifiedEmail: adminEmail,
    adminPassword,
    demoUserId: "learner01",
    demoUserEmail: "learner01@universalcloud.local",
    demoUserVerifiedEmail: adminEmail,
    demoUserPassword: "LearnerPass!2026Secure",
  });

  console.info(`Admin bootstrap complete. adminUid=${result.adminUid}`);
}

main().catch((err) => {
  console.error("Bootstrap failed:", err);
  process.exit(1);
});
