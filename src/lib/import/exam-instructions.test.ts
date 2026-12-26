import assert from "node:assert/strict";
import test from "node:test";

import { extractExamInstructions, looksLikeExamInstruction, proposeSelectionRules } from "./exam-instructions.ts";

test("English 2016 theory instructions are captured and a model answer is not", () => {
  const extracted = extractExamInstructions([
    { paragraph: 1, text: "ENGLISH LANGUAGE 2016 MAY JUNE" },
    { paragraph: 2, text: "PAPER 2: THEORY" },
    { paragraph: 3, text: "Answer three questions in all: one question from Section A and all questions in Sections B and C." },
    { paragraph: 13, text: "At the workshop, I have already learnt the importance of punctuality, patience and careful attention to instructions." },
  ]);
  assert.equal(extracted.paperNumber, "2");
  assert.deepEqual(extracted.generalInstructions, [
    "Answer three questions in all: one question from Section A and all questions in Sections B and C.",
  ]);
  assert.equal(looksLikeExamInstruction("At the workshop, I have already learnt the importance of punctuality, patience and careful attention to instructions."), false);
  assert.equal(looksLikeExamInstruction("Answer:"), false);
  assert.equal(looksLikeExamInstruction("Answer: He had ample time to prepare because the gang's pattern of operating had become predictable."), false);
  assert.equal(looksLikeExamInstruction("Answer one question only from this section. Your answer should be about 450 words long."), true);
});

test("English paper 2 selection proposal follows the printed instruction and section spans", () => {
  const proposal = proposeSelectionRules(
    ["Answer three questions in all: one question from Section A and all questions in Sections B and C."],
    [
      { label: "A", title: "Essay Writing", prompts: ["Answer one question only from this section."], questionNumbers: [1, 2, 3, 4, 5] },
      { label: "B", title: "Comprehension", prompts: ["Read the following passage carefully and answer the questions on it."], questionNumbers: [6] },
      { label: "C", title: "Summary", prompts: ["Read the following passage carefully and answer the questions on it."], questionNumbers: [7] },
    ],
  );
  assert.equal(proposal.confident, true);
  assert.equal(proposal.totalAnswers, 3);
  assert.deepEqual(proposal.sections.map((section) => [section.label, section.mode, section.pick]), [
    ["A", "choose", 1],
    ["B", "all", null],
    ["C", "all", null],
  ]);
});

test("an unrecognised instruction is preserved and not treated as confirmed", () => {
  const proposal = proposeSelectionRules(
    ["Follow the instructions printed in the booklet."],
    [{ label: "A", title: null, prompts: [], questionNumbers: [1, 2] }],
  );
  assert.equal(proposal.confident, false);
  assert.equal(proposal.original, "Follow the instructions printed in the booklet.");
});

test("mathematics compulsory and optional sections are proposed from the instruction", () => {
  const proposal = proposeSelectionRules(
    ["Answer all questions in Section A and any five questions from Section B."],
    [
      { label: "A", title: null, prompts: ["Answer all questions in this section."], questionNumbers: [1, 2, 3, 4, 5] },
      { label: "B", title: null, prompts: ["Answer any five questions."], questionNumbers: [6, 7, 8, 9, 10, 11, 12, 13] },
    ],
  );
  assert.equal(proposal.sections[0]?.mode, "all");
  assert.equal(proposal.sections[1]?.mode, "choose");
  assert.equal(proposal.sections[1]?.pick, 5);
  assert.equal(proposal.confident, true);
  assert.equal(proposal.totalAnswers, 10);
});
