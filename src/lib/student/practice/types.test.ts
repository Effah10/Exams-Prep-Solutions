import assert from "node:assert/strict";
import test from "node:test";

import { parseCheckResult, parsePracticeSession } from "./rpc-parse.ts";
import {
  practiceCountChoices,
  resumeIndex,
  scoreObjectivePractice,
  tallyCheckedAnswers,
  tallyPracticeAnswers,
  type PracticeQuestionItem,
} from "./types.ts";

const feedback = (isCorrect: boolean) => ({ isCorrect, correctOptionId: "o", correctLabel: "A", explanation: null });

test("checked tally counts only checked answers and resumes at the first unchecked", () => {
  const questions = [{ feedback: feedback(true) }, { feedback: null, selection: { optionId: "x", label: "B", text: "" } }, { feedback: feedback(false) }] as PracticeQuestionItem[];
  assert.deepEqual(tallyCheckedAnswers(questions), { checked: 2, correct: 1, incorrect: 1, unchecked: 1, total: 3 });
  assert.equal(resumeIndex(questions), 1);
  assert.equal(resumeIndex([{ feedback: feedback(true) }] as PracticeQuestionItem[]), 0);
});

test("session parser keeps feedback only where the server sent it", () => {
  const session = parsePracticeSession({
    attemptId: "a",
    subjectId: "s",
    status: "in_progress",
    startedAt: "2026-09-28T00:00:00Z",
    questions: [
      { attemptQuestionId: "q1", question: { questionId: "x", options: [] }, feedback: { isCorrect: true, correctOptionId: "o1", correctLabel: "A", explanation: "why" }, contentChanged: true },
      { attemptQuestionId: "q2", question: { questionId: "y", options: [] }, feedback: null },
    ],
  });
  assert.equal(session.questions[0].feedback?.explanation, "why");
  assert.equal(session.questions[0].contentChanged, true);
  assert.equal(session.questions[1].feedback, null);
  assert.equal(session.questions[1].contentChanged, false);
});

test("check result parser flags repeats", () => {
  const parsed = parseCheckResult({ attemptQuestionId: "q", alreadyChecked: true, selection: { optionId: "o", label: "B", text: "t" }, feedback: { isCorrect: false, correctOptionId: "p", correctLabel: "C", explanation: null } });
  assert.equal(parsed.alreadyChecked, true);
  assert.equal(parsed.feedback?.correctLabel, "C");
  assert.equal(parsed.selection?.optionId, "o");
});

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
