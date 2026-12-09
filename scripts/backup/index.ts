import fs from "node:fs/promises";
import path from "node:path";
import { sha256Hex } from "@ucb/auth-core";
import { buildRuntimeDeps } from "@ucb/api";
import type { BackupEnvelope } from "@ucb/shared-types";

/**
 * CLI Backup Script (0 JPY manual/local backup).
 * Strictly excludes passwords, OTP secrets, tokens, and service account keys.
 */
async function main() {
  const deps = buildRuntimeDeps({ env: process.env });
  const nowIso = new Date().toISOString();

  const [applications, appGroups, recordsPage, userSettings] = await Promise.all([
    deps.store.listApplications(),
    deps.store.listAppGroups(),
    deps.store.queryRecords({ limit: 10000 }),
    deps.store.listUserAppSettings(),
  ]);

  const data = {
    applications,
    appGroups,
    records: recordsPage.items,
    userSettings,
  };
  const checksumSha256 = await sha256Hex(JSON.stringify(data));
  const envelope: BackupEnvelope = {
    backupVersion: "1.0.0",
    schemaVersion: 1,
    exportedAt: nowIso,
    scope: "FULL",
    checksumSha256,
    data,
  };

  const outDir = path.resolve(process.cwd(), "backups");
  await fs.mkdir(outDir, { recursive: true });
  const filePath = path.join(outDir, `ucb-backup-${nowIso.slice(0, 10)}.json`);
  await fs.writeFile(filePath, JSON.stringify(envelope, null, 2), "utf8");
  console.info(`Backup saved to ${filePath} (records=${recordsPage.items.length})`);
}

main().catch((err) => {
  console.error("Backup failed:", err);
  process.exit(1);
});
