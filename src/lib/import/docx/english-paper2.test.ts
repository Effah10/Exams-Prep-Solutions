import assert from "node:assert/strict";
import test from "node:test";

import { englishPaper2Fixtures } from "./english-paper2-fixture.ts";
import { buildDocx, wordParagraph } from "./fixture-docx.ts";
import { extractPaperDocx } from "./index.ts";

function theory(buf: Buffer, declaredKind?: "theory") {
  const out = extractPaperDocx(new Uint8Array(buf), { declaredKind });
  assert.equal(out.status, "ok");
  if (out.status !== "ok") throw new Error("unreachable");
  return out.result;
}

const docs = englishPaper2Fixtures();

test("undeclared Paper 2 component without a THEORY heading stays on the objective path", () => {
  const result = theory(docs.sectionA);
  assert.deepEqual(result.sections.map((section) => section.kind), ["objective"]);
  assert.ok(result.warnings.some((warning) => warning.code === "section_boundary_ambiguous"));
});

test("declared theory routes English Paper 2 Section A essays 1-5", () => {
  const section = theory(docs.sectionA, "theory").sections[0];
  assert.equal(section.kind, "theory");
  if (section.kind !== "theory") return;
  assert.deepEqual(section.extraction.questions.map((question) => question.sourceNumber), [1, 2, 3, 4, 5]);
  assert.ok(section.extraction.questions.every((question) => question.parts.length === 0));
});

test("Section B comprehension keeps the passage in Q6 and the section rubric out of the questions", () => {
  const section = theory(docs.sectionB, "theory").sections[0];
  if (section.kind !== "theory") return assert.fail("expected theory");
  assert.deepEqual(section.extraction.questions.map((question) => question.sourceNumber), [6]);
  const [q6] = section.extraction.questions;
  assert.match(q6.prompt, /new market was opened/);
  assert.match(q6.prompt, /plan an extension\./);
  assert.deepEqual(q6.parts.map((part) => part.label), ["a", "b", "c", "d"]);
  assert.deepEqual(q6.parts[3].parts.map((part) => part.label), ["i", "ii"]);
  assert.ok(q6.parts[0].suggestedAnswer, "inline answers stay attached to their part");
});

test("essay verbs, bare Answer: headings and compact parts after a passage stem", () => {
  const body = [
    "ENGLISH LANGUAGE PAPER 2",
    "SECTION A: ESSAY WRITING",
    "Answer one question only from this section.",
    "1. Address a letter to the Minister of Youth Affairs about three harmful practices.",
    "Answer:",
    "Dear Sir or Madam, I write about three practices.",
    "2. You won an essay contest. Submit a report on the tour to the organisers.",
    "Answer:",
    "REPORT ON THE TOUR",
    "3. Contribute an article to your school magazine on recreation.",
    "Answer:",
    "MAKING TIME FOR RECREATION",
    "SECTION B: COMPREHENSION",
    "4. Read the passage and answer the questions that follow.",
    "Passage:",
    "The grant was so meagre that stationery was scarce.",
    "4(a). Give two signs that the grant was inadequate.",
    "Answer: Stationery was scarce.",
    "4(b)(i). Provide a word that could replace “meagre”.",
    "Answer: Scanty.",
  ].map((text) => wordParagraph(text)).join("");
  const section = theory(buildDocx(body), "theory").sections[0];
  if (section.kind !== "theory") return assert.fail("expected theory");
  const questions = section.extraction.questions;
  assert.deepEqual(questions.map((question) => question.sourceNumber), [1, 2, 3, 4]);
  for (const essay of questions.slice(0, 3)) {
    assert.doesNotMatch(essay.prompt, /Answer:|Dear Sir|REPORT ON|MAKING TIME/);
    assert.ok(essay.suggestedAnswer, `essay ${essay.sourceNumber} keeps its model answer`);
  }
  const comprehension = questions[3];
  assert.match(comprehension.prompt, /Read the passage/);
  assert.match(comprehension.prompt, /grant was so meagre/);
  assert.deepEqual(comprehension.parts.map((part) => part.label), ["a", "b"]);
  assert.equal(comprehension.parts[0].prompt, "Give two signs that the grant was inadequate.");
  assert.equal(comprehension.parts[1].parts[0].prompt, "Provide a word that could replace “meagre”.");
});

test("Section C summary and the combined paper", () => {
  const summary = theory(docs.sectionC, "theory").sections[0];
  if (summary.kind !== "theory") return assert.fail("expected theory");
  assert.deepEqual(summary.extraction.questions.map((question) => question.sourceNumber), [7]);
  assert.deepEqual(summary.extraction.questions[0].parts.map((part) => part.label), ["a", "b"]);

  const combined = theory(docs.combined, "theory").sections[0];
  if (combined.kind !== "theory") return assert.fail("expected theory");
  assert.deepEqual(combined.extraction.questions.map((question) => question.sourceNumber), [1, 2, 3, 4, 5, 6, 7]);
});
