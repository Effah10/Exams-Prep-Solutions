import fs from "node:fs";
import { unzipSync } from "fflate";
// Minimal: dump paragraph texts near theory via existing extractor blocks if available
import { extractPaperDocx } from "../src/lib/import/docx/index.ts";

const bytes = fs.readFileSync("./tmp/COMPLETE-2025-local.docx");
const out = extractPaperDocx(bytes);
if (out.status === "rejected") throw new Error(out.code);
const theory = out.result.sections.find((s) => s.kind === "theory");
if (!theory || theory.kind !== "theory") throw new Error("no theory");

// Re-open via wordml blocks through extractTheory path internals by scanning shared + question sources
const shared = theory.extraction.sharedPrompts.map((b, i) => ({ i, text: (b.text || "").replace(/\s+/g, " ").slice(0, 160) }));
console.log("SHARED_COUNT", shared.length);
for (const row of shared) {
  if (/question|section|calculate|define|suggest|diagram|tax|population|production/i.test(row.text)) {
    console.log(String(row.i).padStart(3, " "), row.text);
  }
}
console.log("--- QUESTIONS ---");
for (const q of theory.extraction.questions) {
  console.log("Q", q.sourceNumber, q.sourceLabel, "paras", q.source.startParagraph, "-", q.source.endParagraph, (q.prompt || "").slice(0, 80));
}
