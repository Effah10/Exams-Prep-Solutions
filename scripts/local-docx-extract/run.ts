// LOCAL ONLY. Extracts a DOCX question paper into JSON and a readable report for review.
// Usage: node --experimental-strip-types scripts/local-docx-extract/run.ts "<path to .docx>"
// Output goes to scripts/local-docx-extract/out/ (git-ignored). No network access, no database.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { extractDocx } from "../../src/lib/import/docx/index.ts";

const source = process.argv[2];
if (!source) {
  console.error('Usage: node --experimental-strip-types scripts/local-docx-extract/run.ts "<file.docx>"');
  process.exit(2);
}

const outDir = join(dirname(fileURLToPath(import.meta.url)), "out");
mkdirSync(outDir, { recursive: true });
const stem = basename(source).replace(/\.docx$/i, "").replace(/[^\w-]+/g, "-");

const extraction = extractDocx(readFileSync(source));
if (extraction.status !== "ok") {
  console.error(`Rejected (${extraction.code}): ${extraction.message}`);
  process.exit(1);
}
const { result } = extraction;
writeFileSync(join(outDir, `${stem}.json`), JSON.stringify(result, null, 2));

const lines: string[] = [];
lines.push(`# Extraction report: ${basename(source)}`, "");
lines.push(`Format: ${result.format}. Paragraphs: ${result.summary.paragraphs}. Questions: ${result.summary.questions}. Options: ${result.summary.options}.`);
lines.push(`Answer candidates: ${result.summary.answerCandidates}. Missing explanations: ${result.summary.missingExplanations}.`);
lines.push(`Review status: ${Object.entries(result.summary.byStatus).map(([k, v]) => `${k} ${v}`).join(", ")}.`, "");
lines.push("## Paper details (suggestions only, confirm each)", "");
for (const s of result.paperSuggestions) lines.push(`- ${s.field}: ${s.value ?? "(missing, needs confirmation)"}${s.paragraph ? ` [p${s.paragraph}]` : ""}`);
lines.push("", "## Warnings by code", "");
for (const [code, n] of Object.entries(result.summary.warningCounts)) lines.push(`- ${code}: ${n}`);
if (result.documentWarnings.length) {
  lines.push("", "## Document warnings", "");
  for (const w of result.documentWarnings) lines.push(`- [${w.severity}] ${w.message}`);
}
lines.push("", "## Questions", "");
for (const q of result.questions) {
  lines.push(`### ${q.sourceLabel ?? q.sequence} (sequence ${q.sequence}, paragraph ${q.paragraphs.question}) - ${q.reviewStatus}`, "");
  lines.push(q.questionText.split("\n").map((l) => `> ${l}`).join("\n"), "");
  for (const o of q.options) lines.push(`- ${o.label}. ${o.text}${o.evidence.length ? `  _(${o.evidence.join(", ")})_` : ""}`);
  lines.push("", `Answer candidate: ${q.answer.label ?? "none"} (${q.answer.status}${q.answer.evidence ? `; ${q.answer.evidence}` : ""})`);
  lines.push(`Explanation: ${q.explanation ?? "(none)"}`);
  for (const w of q.warnings) lines.push(`- [${w.severity}] ${w.code}: ${w.message}`);
  lines.push("");
}
writeFileSync(join(outDir, `${stem}.md`), lines.join("\n"));

console.log(JSON.stringify({ questions: result.summary.questions, byStatus: result.summary.byStatus, warnings: result.summary.warningCounts, paper: result.paperSuggestions.filter((s) => s.value) }, null, 2));
console.log(`Wrote ${join(outDir, `${stem}.json`)} and .md`);
