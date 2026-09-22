import assert from "node:assert/strict";
import test from "node:test";

import {
  practiceCountChoices,
  scoreObjectivePractice,
  tallyPracticeAnswers,
  type PracticeQuestionItem,
} from "./types.ts";

test("practice count choices never invent questions beyond availability", () => {
  assert.deepEqual(practiceCountChoices(0), []);
  assert.deepEqual(practiceCountChoices(3), [3]);
  assert.deepEqual(practiceCountChoices(12), [5, 10]);
  assert.deepEqual(practiceCountChoices(20), [5, 10, 15, 20]);
});

test("tally distinguishes answered and unanswered", () => {
  const questions = [
    { selection: { optionId: "a", label: "A", text: "x" } },
    { selection: null },
  ] as PracticeQuestionItem[];
  assert.deepEqual(tallyPracticeAnswers(questions), { answered: 1, unanswered: 1, total: 2 });
});

test("objective marking is one point each with no negatives", () => {
  const result = scoreObjectivePractice([
    { selectedOptionId: "1", correctOptionId: "1" },
    { selectedOptionId: "2", correctOptionId: "1" },
    { selectedOptionId: null, correctOptionId: "1" },
  ]);
  assert.equal(result.correct, 1);
  assert.equal(result.incorrect, 1);
  assert.equal(result.unanswered, 1);
  assert.equal(result.score, 1);
  assert.equal(result.maximum, 3);
  assert.equal(result.percentage, 33.33);
});
