import { readFileSync, mkdirSync, writeFileSync } from "fs";
import { readZip } from "../src/lib/import/docx/zip.ts";
import { extractPaperDocx } from "../src/lib/import/docx/index.ts";

const buf = readFileSync("tmp/COMPLETE-2025-local.docx");
const zip = readZip(buf);
const media = zip.names.filter((n) => n.startsWith("word/media/"));
console.log("media count", media.length);
console.log(media.slice(0, 40));

const rels = zip.text("word/_rels/document.xml.rels") || "";
const relHits = [...rels.matchAll(/Id="(rId\d+)"[^>]*Target="([^"]+)"/g)].map((m) => ({ id: m[1], target: m[2] }));
console.log("rels media", relHits.filter((r) => /media\//.test(r.target)).length);

const extracted = extractPaperDocx(buf);
if (extracted.status !== "ok") throw new Error(String(extracted.status));
const obj = extracted.result.sections.find((s) => s.kind === "objective");
const q19 = obj?.extraction.questions.find((q) => q.sourceNumber === 19);
const q31 = obj?.extraction.questions.find((q) => q.sourceNumber === 31);
const q32 = obj?.extraction.questions.find((q) => q.sourceNumber === 32);
for (const q of [q19, q31, q32]) {
  if (!q) continue;
  console.log("--- Q", q.sourceNumber);
  console.log("warnings", q.warnings.map((w) => `${w.code}:${w.message.slice(0, 80)}`));
  console.log("stem", (q.questionText || "").slice(0, 120));
  console.log("expl", (q.explanation || "").slice(0, 160));
}

mkdirSync("tmp/complete-media", { recursive: true });
writeFileSync("tmp/complete-media/index.json", JSON.stringify({ media, relHits }, null, 2));
