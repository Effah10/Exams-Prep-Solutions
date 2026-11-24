import { readFileSync } from "fs";
import { extractPaperDocx } from "../src/lib/import/docx/index.ts";

const path = "tmp/COMPLETE-2025-local.docx";
const buf = readFileSync(path);
const r = extractPaperDocx(buf);
if (r.status !== "ok") {
  console.log("status", r.status, r.reason);
  process.exit(1);
}
console.log("summary", r.result.summary ?? r.result.format);
for (const s of r.result.sections) {
  const qs = s.extraction.questions;
  console.log(s.kind, (s.heading?.text ?? "").slice(0, 80), "qs", qs.length);
  if (s.kind === "theory") {
    console.log(" theory sections meta", s.extraction.sections?.map((x) => x.title || x.label));
    for (const q of qs) {
      console.log(" ", q.sourceNumber, "|", (q.section ?? "(null)").slice(0, 80));
    }
  }
}
