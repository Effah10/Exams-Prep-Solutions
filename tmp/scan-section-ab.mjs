import { readFileSync } from "fs";
import { readZip } from "../src/lib/import/docx/zip.ts";
import { readBlocks } from "../src/lib/import/docx/wordml.ts";
import { extractPaperDocx } from "../src/lib/import/docx/index.ts";

const path = process.argv[2] || "tmp/COMPLETE-2025-local.docx";
const buf = readFileSync(path);
const paper = extractPaperDocx(buf);
if (paper.status !== "ok") {
  console.log("paper rejected", paper);
  process.exit(1);
}
const theory = paper.result.sections.find((s) => s.kind === "theory");
console.log("theory heading", theory?.heading?.text, "qs", theory?.extraction?.questions?.length);
for (const q of theory?.extraction?.questions || []) {
  console.log("Q", q.sourceNumber, "section=", q.section, "start=", q.source?.startParagraph, "prompt=", (q.prompt || "").slice(0, 70));
}
console.log("--- SECTION-like paragraphs ---");
const zip = readZip(buf);
const blocks = readBlocks(zip);
for (const b of blocks) {
  const t = (b.text || "").replace(/\s+/g, " ").trim();
  if (!t) continue;
  if (/SECTION\s*[A-Z0-9]|DATA RESPONSE|ESSAY QUESTIONS|ANSWER ALL|ANSWER ANY/i.test(t)) {
    console.log(b.index, t.slice(0, 180));
  }
}
console.log("--- mains around Q3-Q8 ---");
for (const b of blocks) {
  const t = (b.text || "").replace(/\s+/g, " ").trim();
  if (!t) continue;
  if (/^(?:Q\.?\s*)?(?:[4-8]|1[0-2])[\.\):\s]/.test(t) && b.index > 400) {
    console.log(b.index, t.slice(0, 140));
  }
}
