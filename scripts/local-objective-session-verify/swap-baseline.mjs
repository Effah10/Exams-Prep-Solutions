/**
 * Temporarily puts the committed (pre-change) session views and actions back so the same measurement can run against
 * the original code, then restores the working copies. Backups live in artifacts/working-copy/.
 *
 *   node scripts/local-objective-session-verify/swap-baseline.mjs baseline
 *   node scripts/local-objective-session-verify/swap-baseline.mjs restore
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..", "..");
const backupDir = path.join(__dirname, "artifacts", "working-copy");
const FILES = [
  "src/components/student/past-papers/past-paper-session-view.tsx",
  "src/components/student/mock/mock-session-view.tsx",
  "src/components/student/practice/practice-session-view.tsx",
  "src/lib/student/past-papers/actions.ts",
  "src/lib/student/mock/actions.ts",
  "src/lib/student/practice/actions.ts",
];

const mode = process.argv[2];
if (mode === "baseline") {
  if (fs.existsSync(backupDir)) throw new Error("A backup already exists; run restore first.");
  for (const file of FILES) {
    const target = path.join(backupDir, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(path.join(repoRoot, file), target);
    const committed = execFileSync("git", ["show", `HEAD:${file}`], { cwd: repoRoot, maxBuffer: 16 * 1024 * 1024 });
    fs.writeFileSync(path.join(repoRoot, file), committed);
  }
  console.log(`Committed versions in place for ${FILES.length} files; working copies backed up.`);
} else if (mode === "restore") {
  for (const file of FILES) fs.copyFileSync(path.join(backupDir, file), path.join(repoRoot, file));
  fs.rmSync(backupDir, { recursive: true, force: true });
  console.log(`Restored ${FILES.length} working copies.`);
} else {
  throw new Error("Usage: swap-baseline.mjs baseline|restore");
}
