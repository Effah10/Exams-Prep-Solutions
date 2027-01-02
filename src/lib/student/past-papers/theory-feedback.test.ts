import assert from "node:assert/strict";
import { test } from "node:test";

import { markLevel, parseTheoryFeedback } from "./theory-feedback.ts";

test("feedback joins marks with the notes for the same part", () => {
  const feedback = parseTheoryFeedback({
    markedByAi: true, practiceMarks: true,
    questions: [{
      attemptQuestionId: "aq", maximum: "10", unanswered: false,
      parts: [{ key: "a", label: "a", awarded: "0", maximum: "4" }, { key: "b", label: "b", awarded: 5.5, maximum: 6 }],
      detail: { parts: [{ key: "b", feedback: "Good", correctAnswer: "42" }], strengths: ["Clear", " "], aspects: [{ name: "Content" }] },
      modelAnswer: " ",
    }, { maximum: 3 }],
  });
  assert.equal(feedback?.questions.length, 1);
  const [question] = feedback!.questions;
  assert.equal(question.parts[0].awarded, 0);
  assert.equal(question.parts[0].feedback, null);
  assert.equal(question.parts[1].correctAnswer, "42");
  assert.deepEqual(question.strengths, ["Clear"]);
  assert.deepEqual(question.aspects, []);
  assert.equal(question.modelAnswer, null);
  assert.equal(parseTheoryFeedback(null), null);
});

test("mark levels separate full, partial and none", () => {
  assert.deepEqual([markLevel(4, 4), markLevel(0.5, 4), markLevel(0, 4)], ["full", "partial", "none"]);
});
