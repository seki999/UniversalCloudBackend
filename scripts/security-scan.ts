import fs from "node:fs/promises";
import path from "node:path";

/**
 * Automated Secret Leak Scanner for both source files and frontend build artifacts (dist/).
 * Verifies zero private keys, service account JSON, HMAC secrets, or Brevo/Apps Script secrets leak.
 */
const SECRET_PATTERNS: Array<{ name: string; regex: RegExp }> = [
  { name: "Private Key Block", regex: /-----BEGIN (?:RSA |EC )?PRIVATE KEY-----(?:\\n|\r?\n)+[A-Za-z0-9+/=]{20,}/ },
  { name: "Google Service Account JSON", regex: /"type"\s*:\s*"service_account"/ },
  { name: "OTP HMAC Secret literal", regex: /OTP_HMAC_SECRET\s*=\s*(?!REPLACE_WITH)[a-fA-F0-9]{32,}/ },
  { name: "Session Secret literal", regex: /SESSION_SIGNING_SECRET\s*=\s*(?!REPLACE_WITH)[a-fA-F0-9]{32,}/ },
  { name: "Brevo API Key", regex: /xkeysib-[a-zA-Z0-9-]{32,}/ },
  { name: "Google API Key (AIza)", regex: /AIza[0-9A-Za-z\-_]{35}/ },
];

const IGNORE_DIRS = new Set(["node_modules", ".git", ".firebase", "playwright-report", "test-results"]);

async function walk(dir: string, files: string[] = []): Promise<string[]> {
  const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    if (IGNORE_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      await walk(full, files);
    } else if (/\.(ts|js|mjs|cjs|vue|json|html|yaml|yml|css|env)$/i.test(entry.name)) {
      files.push(full);
    }
  }
  return files;
}

export async function scanDirectoryForSecrets(rootDir: string): Promise<Array<{ file: string; pattern: string }>> {
  const files = await walk(rootDir);
  const findings: Array<{ file: string; pattern: string }> = [];

  for (const file of files) {
    if (file.endsWith(".env.example") || file.endsWith("security-scan.ts") || file.endsWith("secret-scan.test.ts")) {
      continue;
    }
    const content = await fs.readFile(file, "utf8").catch(() => "");
    for (const pat of SECRET_PATTERNS) {
      if (pat.regex.test(content)) {
        findings.push({ file: path.relative(rootDir, file), pattern: pat.name });
      }
    }
  }
  return findings;
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith("security-scan.ts")) {
  const root = process.cwd();
  scanDirectoryForSecrets(root).then((findings) => {
    if (findings.length > 0) {
      console.error("SECRET SCAN FAILED! Findings:", findings);
      process.exit(1);
    }
    console.info("Secret scan passed: 0 leaked secrets found.");
  });
}
