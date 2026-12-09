import path from "node:path";
import { describe, expect, it } from "vitest";
import { scanDirectoryForSecrets } from "../../scripts/security-scan.js";

describe("Security Scan — Source & Frontend Build Artifacts (Test #26)", () => {
  it("contains zero leaked private keys, service account JSON, or HMAC secrets across workspace and dist/", async () => {
    const rootDir = path.resolve(process.cwd());
    const findings = await scanDirectoryForSecrets(rootDir);
    expect(findings).toEqual([]);
  });
});
