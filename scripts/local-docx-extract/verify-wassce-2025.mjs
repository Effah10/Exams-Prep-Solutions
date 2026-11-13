import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const docxPath =
  process.argv[2] ||
  "C:/Users/Effah/Downloads/EXAMS PREP QUESTIONS/Integrated Science/WASSCE 2025/2025 WASSCE OBJECTIVES.docx";

const { extractDocx } = await import(
  pathToFileURL(path.join(process.cwd(), "src/lib/import/docx/index.ts")).href
);

const bytes = new Uint8Array(fs.readFileSync(docxPath));
const out = extractDocx(bytes);
if (out.status !== "ok") {
  console.error(out);
  process.exit(1);
}

const qs = out.result.questions;
const problems = [];
for (const q of qs) {
  const bad =
    q.options.length !== 4 ||
    q.answer.status !== "candidate" ||
    !q.explanation ||
    q.answer.optionIndex === null;
  if (bad) {
    problems.push({
      n: q.sourceNumber,
      opts: q.options.length,
      labels: q.options.map((o) => o.label).join(""),
      ans: q.answer,
      expl: (q.explanation || "").slice(0, 80),
      warn: q.warnings.map((w) => w.code),
      unsup: q.unsupported?.map((u) => u.kind),
      status: q.reviewStatus,
    });
  }
}

const q1 = qs.find((q) => q.sourceNumber === 1);
const q2 = qs.find((q) => q.sourceNumber === 2);

console.log(
  JSON.stringify(
    {
      summary: out.result.summary,
      q1: {
        opts: q1?.options.map((o) => o.text),
        answer: q1?.answer,
        expl: q1?.explanation?.slice(0, 80),
      },
      q2: {
        opts: q2?.options.map((o) => o.text),
        answer: q2?.answer,
        expl: q2?.explanation?.slice(0, 80),
      },
      problemCount: problems.length,
      problems,
    },
    null,
    2,
  ),
);
