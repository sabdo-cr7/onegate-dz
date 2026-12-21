import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

/**
 * Strict allowlist of official outbound domains permitted inside OneGate DZ adapter source files.
 * CI fails automatically if any unapproved URL or dangerous API is introduced.
 */
const ALLOWED_HOSTS = new Set([
  "pay.chargily.net",
  "api.oneclickdz.com",
  "devapi.slick-pay.com",
  "prodapi.slick-pay.com",
  "www.sofizpay.com",
  "test2.satim.dz",
  "cib.satim.dz",
  "epay.guiddini.dz",
  "127.0.0.1",
  "localhost",
]);

const FORBIDDEN_PATTERNS = [
  { name: "eval()", regex: /\beval\s*\(/ },
  { name: "new Function()", regex: /\bnew\s+Function\s*\(/ },
  { name: "child_process", regex: /\bchild_process\b/ },
  { name: "node:fs", regex: /\b(?:node:)?fs\b/ },
];

const ROOT = process.cwd();
const PACKAGES_DIR = join(ROOT, "packages");

function walkSourceFiles(dir) {
  const results = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      if (entry === "__tests__" || entry === "dist" || entry === "node_modules") continue;
      results.push(...walkSourceFiles(full));
    } else if (entry.endsWith(".ts") && !entry.endsWith(".test.ts")) {
      results.push(full);
    }
  }
  return results;
}

const files = walkSourceFiles(PACKAGES_DIR);
const violations = [];

for (const file of files) {
  const content = readFileSync(file, "utf8");
  const rel = relative(ROOT, file).replace(/\\/g, "/");

  for (const rule of FORBIDDEN_PATTERNS) {
    if (rule.regex.test(content)) {
      violations.push(`[FORBIDDEN API] ${rel}: contains ${rule.name}`);
    }
  }

  const urls = content.match(/https?:\/\/[^\s"'`)\\\]>]+/g) || [];
  for (const rawUrl of urls) {
    // Skip dynamic template literals like http://${host}:${port}
    if (rawUrl.includes("${")) continue;
    try {
      const parsed = new URL(rawUrl);
      if (!ALLOWED_HOSTS.has(parsed.hostname)) {
        violations.push(`[UNAPPROVED URL] ${rel}: ${rawUrl} (host "${parsed.hostname}" not in allowlist)`);
      }
    } catch {
      violations.push(`[INVALID URL] ${rel}: ${rawUrl}`);
    }
  }
}

if (violations.length > 0) {
  console.error("\nOneGate DZ Security Audit FAILED:\n");
  for (const v of violations) {
    console.error("  - " + v);
  }
  console.error("");
  process.exit(1);
}

console.log(`OneGate DZ Security Audit PASSED: ${files.length} source files verified against official gateway allowlist.`);
