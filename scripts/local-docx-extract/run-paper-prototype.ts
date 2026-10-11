// LOCAL ONLY. Runs the mixed objective/theory prototype and writes git-ignored review output.
// Usage: node --experimental-strip-types scripts/local-docx-extract/run-paper-prototype.ts "<file.docx>"
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { extractPaperDocx, type ExtractedTheoryQuestion, type TheoryPart } from "../../src/lib/import/docx/index.ts";

const source = process.argv[2];
if (!source) {
  console.error('Usage: node --experimental-strip-types scripts/local-docx-extract/run-paper-prototype.ts "<file.docx>"');
  process.exit(2);
}

const extraction = extractPaperDocx(readFileSync(source));
if (extraction.status === "rejected") {
  console.error(`Rejected (${extraction.code}): ${extraction.message}`);
  process.exit(1);
}

const outDir = join(dirname(fileURLToPath(import.meta.url)), "out");
mkdirSync(outDir, { recursive: true });
const stem = basename(source).replace(/\.docx$/i, "").replace(/[^\w-]+/g, "-");
writeFileSync(join(outDir, `${stem}-paper-prototype.json`), JSON.stringify(extraction.result, null, 2));

const lines = [`# Paper extraction prototype: ${basename(source)}`, "", `Sections: ${extraction.result.summary.sectionKinds.join(", ")}.`, `Objective questions: ${extraction.result.summary.objectiveQuestions}.`, `Theory questions: ${extraction.result.summary.theoryQuestions}.`, ""];
for (const warning of extraction.result.warnings) lines.push(`- [warning] ${warning.code}: ${warning.message}`);
for (const section of extraction.result.sections) {
  lines.push(`## ${section.kind === "objective" ? "Objective" : "Theory"}`, "");
  if (section.kind === "objective") {
    lines.push(`Questions: ${section.extraction.summary.questions}; candidates: ${section.extraction.summary.answerCandidates}; blocked: ${section.extraction.summary.byStatus.blocked}.`, "");
    continue;
  }
  const summary = section.extraction.summary;
  lines.push(`Questions: ${summary.questions}; parts: ${summary.parts}; suggested-answer associations: ${summary.suggestedAnswers}; questions needing boundary/scope review: ${summary.ambiguousItems}; unsupported items: ${summary.unsupportedItems}.`, "");
  for (const question of section.extraction.questions) renderQuestion(lines, question);
}
writeFileSync(join(outDir, `${stem}-paper-prototype.md`), lines.join("\n"));

console.log(JSON.stringify({ file: basename(source), ...extraction.result.summary, sections: extraction.result.sections.map((section) => ({ kind: section.kind, summary: section.extraction.summary })) }, null, 2));
console.log(`Wrote ${join(outDir, `${stem}-paper-prototype.json`)} and .md`);

function renderQuestion(lines: string[], question: ExtractedTheoryQuestion) {
  lines.push(`### Question ${question.sourceNumber ?? question.sequence}`, "", `Section: ${question.section ?? "(none)"}. Source: paragraphs ${question.source.startParagraph}-${question.source.endParagraph}.`, "");
  if (question.prompt) lines.push(`Prompt: ${question.prompt}`, "");
  renderParts(lines, question.parts, "");
  if (question.suggestedAnswer) lines.push(`Suggested answer: ${question.suggestedAnswer.blocks.length + (question.suggestedAnswer.heading ? 1 : 0)} block(s), paragraphs ${question.suggestedAnswer.source.startParagraph}-${question.suggestedAnswer.source.endParagraph}.`);
  for (const warning of question.warnings) lines.push(`- [${warning.severity}] ${warning.code}: ${warning.message}`);
  lines.push("");
}

function renderParts(lines: string[], parts: TheoryPart[], prefix: string) {
  for (const part of parts) {
    const label = `${prefix}${part.label}`;
    lines.push(`- Part ${label}: ${part.prompt || "(shared/implicit prompt)"} [p${part.source.startParagraph}-${part.source.endParagraph}]${part.suggestedAnswer ? `; answer p${part.suggestedAnswer.source.startParagraph}-${part.suggestedAnswer.source.endParagraph}` : "; no answer association"}`);
    renderParts(lines, part.parts, `${label}.`);
  }
}
