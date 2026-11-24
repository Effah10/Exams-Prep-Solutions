import { readFileSync } from "fs";
import { extractPaperDocx } from "../src/lib/import/docx/index.ts";

const buf = readFileSync("tmp/COMPLETE-2025-local.docx");
const r = extractPaperDocx(buf);
if (r.status !== "ok") throw new Error(r.status);
const obj = r.result.sections.find((s) => s.kind === "objective");
for (const n of [19, 31, 32]) {
  const q = obj.extraction.questions.find((row) => row.sourceNumber === n);
  console.log("--- Q", n);
  console.log("stem", (q.stem || "").slice(0, 140));
  console.log("expl", (q.explanation || "").slice(0, 160));
  console.log("assets", q.assets);
  console.log("warnings", q.warnings.filter((w) => w.code === "unsupported_content").map((w) => w.message));
  console.log("status", q.reviewStatus);
}
