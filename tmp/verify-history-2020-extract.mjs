/**
 * Local check: History WASSCE 2020 mixed docx should yield 50 objective + theory section.
 * Run: node --experimental-strip-types tmp/verify-history-2020-extract.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { extractPaperDocx } = await import(new URL("../src/lib/import/docx/index.ts", import.meta.url).href);

const docxPath = path.join(root, "tmp", "WASSCE-2020-History.docx");
if (!fs.existsSync(docxPath)) {
  console.error("Missing", docxPath);
  process.exit(1);
}

const paper = extractPaperDocx(new Uint8Array(fs.readFileSync(docxPath)));
if (paper.status !== "ok") {
  console.error(paper);
  process.exit(1);
}

const objective = paper.result.sections.find((s) => s.kind === "objective");
const theory = paper.result.sections.find((s) => s.kind === "theory");
const objQs = objective?.extraction.questions ?? [];
const nums = objQs.map((q) => q.sourceNumber);
const missing = [...Array(50)].map((_, i) => i + 1).filter((n) => !nums.includes(n));
const theoryCount = theory?.extraction.questions?.length ?? 0;

const report = {
  contentKind: paper.result.contentKind,
  objectiveCount: objQs.length,
  missingObjectiveNumbers: missing,
  theoryCount,
  summary: paper.result.summary,
};

console.log(JSON.stringify(report, null, 2));

const ok = objQs.length === 50 && missing.length === 0 && theoryCount >= 1;
if (!ok) process.exit(1);