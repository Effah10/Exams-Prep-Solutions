import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const root = path.resolve(".");
const mod = await import(pathToFileURL(path.join(root, "src/lib/import/docx/index.ts")).href);
const buf = fs.readFileSync(path.join(root, "tmp/2025_WASSCE_OBJECTIVES.docx"));
const extraction = mod.extractDocx(new Uint8Array(buf));
if (extraction.status !== "ok") {
  fs.writeFileSync(path.join(root, "tmp/diag-q9-fractions.json"), JSON.stringify(extraction, null, 2));
  console.log(JSON.stringify(extraction, null, 2));
  process.exit(1);
}
const result = extraction.result;
const questions = result.questions || [];

const q9 =
  questions.find((q) => q.sourceNumber === 9) ||
  questions.find((q) => /moles|14\.6|HCl/i.test(`${q.questionText}\n${q.explanation || ""}`));

const summary = {
  questionCount: questions.length,
  documentWarnings: result.documentWarnings?.slice?.(0, 5) ?? result.documentWarnings,
  q9: q9
    ? {
        sourceNumber: q9.sourceNumber,
        reviewStatus: q9.reviewStatus,
        questionText: q9.questionText,
        explanation: q9.explanation,
        options: q9.options,
        answer: q9.answer,
        unsupported: q9.unsupported,
        warnings: q9.warnings,
        paragraphIndexes: q9.paragraphIndexes ?? q9.paragraphs,
        blockRange: { start: q9.startParagraph, end: q9.endParagraph },
      }
    : null,
  neighbors: questions.slice(7, 11).map((q) => ({
    n: q.sourceNumber,
    status: q.reviewStatus,
    expl: (q.explanation || "").slice(0, 200),
    options: (q.options || []).map((o) => o.text || o.label || o),
    uns: (q.unsupported || []).map((u) => ({ kind: u.kind, paragraph: u.paragraph, detail: u.detail })),
    warn: (q.warnings || []).map((w) => w.code),
  })),
};

fs.writeFileSync(path.join(root, "tmp/diag-q9-fractions.json"), JSON.stringify(summary, null, 2));
console.log(JSON.stringify(summary, null, 2));
