import { execFileSync } from "node:child_process";
import { readFileSync, existsSync, statSync } from "node:fs";

const files = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "-z"], { encoding: "utf8" })
  .split("\0").filter(Boolean);
const patterns = [
  /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/,
  /\beyJ[A-Za-z0-9_-]{15,}\.eyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{20,}\b/,
  /\b(?:sb_secret_|sbp_)[A-Za-z0-9_-]{20,}\b/,
];
let failed = false;
for (const file of new Set(files)) {
  if (!existsSync(file) || !statSync(file).isFile() || statSync(file).size > 2_000_000) continue;
  const text = readFileSync(file, "utf8");
  if (patterns.some(pattern => pattern.test(text))) {
    console.error("Possible secret in " + file + " (value suppressed)");
    failed = true;
  }
}
if (failed) process.exitCode = 1;
