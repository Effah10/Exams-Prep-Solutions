
import fs from "node:fs";
import { extractPaperDocx } from "../src/lib/import/docx/index.ts";
const bytes = fs.readFileSync("./tmp/COMPLETE-2025-local.docx");
const out = extractPaperDocx(bytes);
if (out.status === "rejected") {
  console.log(JSON.stringify({ status: out.status, code: out.code }, null, 2));
  process.exit(1);
}
const theory = out.result.sections.find((s) => s.kind === "theory");
const report = {
  contentKind: out.result.contentKind,
  summary: out.result.summary,
  theoryQuestions: theory?.extraction.questions.map((q) => ({
    sourceNumber: q.sourceNumber,
    sourceLabel: q.sourceLabel,
    section: q.section,
    prompt: (q.prompt || q.parts?.[0]?.prompt || "").slice(0, 140),
    parts: q.parts?.length ?? 0,
    warnings: q.warnings.map((w) => w.code),
  })),
  theorySharedPromptCount: theory?.extraction.sharedPrompts?.length ?? 0,
  theorySharedPromptPreview: (theory?.extraction.sharedPrompts ?? []).slice(0, 12).map((b) => (b.text || "").slice(0, 120)),
  theorySections: theory?.extraction.sections?.map((s) => ({
    label: s.label,
    title: s.title,
    shared: (s.sharedPrompts ?? []).slice(0, 8).map((b) => (b.text || "").slice(0, 100)),
  })),
  theoryDocumentWarnings: theory?.extraction.documentWarnings ?? [],
};
fs.writeFileSync("./tmp/complete-theory-extract.json", JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
