import { readFileSync, writeFileSync } from "fs";
import { extractPaperDocx } from "../src/lib/import/docx/index.ts";

const buf = readFileSync("tmp/COMPLETE-2025-local.docx");
const out = extractPaperDocx(buf);
if (out.status !== "ok") {
  console.error(JSON.stringify(out, null, 2));
  process.exit(1);
}

const report = { objectives: [], theory: [] };
const obj = out.result.sections.find((s) => s.kind === "objective");
const theory = out.result.sections.find((s) => s.kind === "theory");

if (obj?.kind === "objective") {
  for (const n of [19, 31, 32, 34, 41, 45]) {
    const q = obj.extraction.questions.find((x) => x.sourceNumber === n);
    if (!q) {
      report.objectives.push({ n, missing: true });
      continue;
    }
    report.objectives.push({
      n,
      ans: q.answer,
      opts: q.options.map((o) => ({ label: o.label, text: o.text })),
      assets: (q.assets || []).map((a) => ({ role: a.role, mime: a.mime, path: a.path, recoverable: a.recoverable })),
      warnings: q.warnings.map((w) => ({ code: w.code, severity: w.severity, message: w.message })),
      expl: q.explanation,
      stem: q.questionText?.slice(0, 120),
    });
  }
}

if (theory?.kind === "theory") {
  for (const q of theory.extraction.questions) {
    report.theory.push({
      n: q.sourceNumber,
      prompt: q.prompt,
      parts: q.parts?.map((p) => ({
        label: p.label,
        prompt: p.prompt?.slice(0, 100),
        suggestion: p.suggestedAnswer ? "yes" : "no",
        parts: p.parts?.length ?? 0,
      })),
      status: q.reviewStatus,
      warnings: q.warnings.map((w) => w.code),
    });
  }
}

writeFileSync("tmp/complete-key-qs-reextract.json", JSON.stringify(report, null, 2));
console.log("wrote tmp/complete-key-qs-reextract.json");
console.log(
  report.objectives.map((q) => `${q.n}: ans=${q.ans?.label ?? q.ans?.status} opts=${q.opts?.map((o) => o.label).join("")} assets=${(q.assets || []).map((a) => a.role).join(",")}`).join("\n"),
);
console.log(
  report.theory.map((q) => `T${q.n}: prompt=${JSON.stringify((q.prompt || "").slice(0, 40))} parts=${q.parts?.length} status=${q.status}`).join("\n"),
);
