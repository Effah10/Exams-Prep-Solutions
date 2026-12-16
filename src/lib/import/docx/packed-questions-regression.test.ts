/**
 * Regression for the packed objective DOCX (2020 NOV OBJ EDITED):
 * worked equations stay with their questions, Roman/statement packs keep order,
 * and the paper extracts as 50 items with four options each.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { extractDocx } from "./index.ts";

const fixture = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../../scripts/fixtures/2020-NOV-OBJ-EDITED.docx",
);

function load() {
  const out = extractDocx(readFileSync(fixture));
  assert.equal(out.status, "ok", out.status === "rejected" ? out.message : "extract failed");
  return out.result;
}

test("packed 2020 NOV OBJ extracts fifty questions with four options each", () => {
  const { questions } = load();
  assert.equal(questions.length, 50);
  for (const question of questions) {
    assert.equal(question.options?.length, 4, `Q${question.sourceNumber} option count`);
    assert.deepEqual(
      question.options?.map((option) => option.label),
      ["A", "B", "C", "D"],
      `Q${question.sourceNumber} option labels`,
    );
  }
});

test("Q29 keeps the concentration working in the explanation", () => {
  const question = load().questions.find((row) => row.sourceNumber === 29);
  assert.ok(question);
  assert.match(question.questionText, /sodium hydroxide/i);
  assert.doesNotMatch(question.questionText, /Concentration\s*=/);
  assert.match(question.explanation ?? "", /Number of moles/i);
  assert.match(question.explanation ?? "", /0\.25/);
  assert.equal(question.answer?.label, "B");
  assert.equal(question.options?.length, 4);
});

test("Q30 keeps Ca(NO3)2 statements in order and does not steal the working as a question", () => {
  const { questions } = load();
  const question = questions.find((row) => row.sourceNumber === 30);
  assert.ok(question);
  assert.equal(questions.filter((row) => row.sourceNumber === 30).length, 1);
  assert.deepEqual(
    question.statements?.map((row) => row.label),
    ["I", "II", "III"],
  );
  assert.match(question.questionText, /Ca\(NO₃\)₂ is the salt produced/i);
  assert.match(question.questionText, /I\.\s*CaCO₃ and HNO₃/);
  assert.match(question.questionText, /II\.\s*CaO and HNO₃/);
  assert.match(question.questionText, /III\.\s*Ca\(OH\)₂ and HCl/);
  const stemIndex = question.questionText.search(/Ca\(NO₃\)₂ is the salt produced/i);
  const iIndex = question.questionText.search(/I\.\s*CaCO₃/);
  const whichIndex = question.questionText.indexOf("Which of the statements");
  assert.ok(stemIndex >= 0 && iIndex > stemIndex && whichIndex > iIndex);
  assert.equal(question.answer?.label, "B");
  assert.equal(question.options?.length, 4);
});

test("Q32 keeps diabetes statements I–III before the options", () => {
  const question = load().questions.find((row) => row.sourceNumber === 32);
  assert.ok(question);
  assert.deepEqual(
    question.statements?.map((row) => [row.label, row.text]),
    [
      ["I", "having regular physical exercise."],
      ["II", "taking appropriate diet."],
      ["III", "adherence to drug prescriptions."],
    ],
  );
  assert.match(question.questionText, /Diabetes management involves/i);
  assert.ok(
    question.questionText.indexOf("I. having regular") <
      question.questionText.indexOf("Which of the statements"),
  );
  assert.equal(question.answer?.label, "D");
  assert.equal(question.options?.length, 4);
});

test("Q37 maps Cyrillic option B and keeps the radioisotope statement pack", () => {
  const question = load().questions.find((row) => row.sourceNumber === 37);
  assert.ok(question);
  assert.equal(question.statements?.length, 3);
  assert.equal(question.statements?.[0]?.label, "I");
  assert.match(question.statements?.[0]?.text ?? "", /food preservation/i);
  assert.match(question.questionText, /Radioisotopes are used in/i);
  assert.deepEqual(
    question.options?.map((option) => option.label),
    ["A", "B", "C", "D"],
  );
  assert.equal(question.answer?.label, "D");
});

test("Q47 keeps a clean four-option quality-of-sound item", () => {
  const question = load().questions.find((row) => row.sourceNumber === 47);
  assert.ok(question);
  assert.equal(question.statements?.length ?? 0, 0);
  assert.deepEqual(
    question.options?.map((option) => option.text),
    ["Frequency", "Loudness", "Overtones", "Wavelength"],
  );
  assert.equal(question.answer?.label, "C");
  assert.match(question.explanation ?? "", /overtones|timbre|quality/i);
});
