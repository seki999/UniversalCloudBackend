import fs from "node:fs/promises";
import { sha256Hex } from "@ucb/auth-core";
import { buildRuntimeDeps } from "@ucb/api";
import type { BackupEnvelope } from "@ucb/shared-types";

async function main() {
  const filePath = process.argv[2];
  if (!filePath) {
    console.error("Usage: pnpm restore <path-to-backup.json>");
    process.exit(1);
  }
  const raw = await fs.readFile(filePath, "utf8");
  const envelope = JSON.parse(raw) as BackupEnvelope;
  const computed = await sha256Hex(JSON.stringify(envelope.data));
  if (envelope.checksumSha256 && computed !== envelope.checksumSha256) {
    console.error("ERROR: Backup SHA-256 checksum mismatch!");
    process.exit(1);
  }

  const deps = buildRuntimeDeps({ env: process.env });
  for (const app of envelope.data.applications ?? []) {
    await deps.store.saveApplication(app);
  }
  for (const grp of envelope.data.appGroups ?? []) {
    await deps.store.saveAppGroup(grp);
  }
  for (const rec of envelope.data.records ?? []) {
    await deps.store.saveRecord(rec);
  }
  for (const st of envelope.data.userSettings ?? []) {
    await deps.store.saveUserAppSettings(st);
  }
  console.info(
    `Restore complete: apps=${envelope.data.applications?.length ?? 0}, records=${envelope.data.records?.length ?? 0}`
  );
}

main().catch((err) => {
  console.error("Restore failed:", err);
  process.exit(1);
});
