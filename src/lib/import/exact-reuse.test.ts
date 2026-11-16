import assert from "node:assert/strict";
import test from "node:test";

import { reuseStateLabel, verifiedExactBankReuse, type BankReuseCandidate } from "./exact-reuse.ts";

const bank: BankReuseCandidate = {
  id: "q1",
  subjectId: "sub1",
  questionType: "objective",
  questionText: "Capital of Ghana is",
  options: [
    { label: "A", text: "Accra" },
    { label: "B", text: "Kumasi" },
  ],
  correctOptionLabel: "A",
  preview: "Capital of Ghana is",
};

test("verifiedExactBankReuse accepts exact stem options and answer", () => {
  const result = verifiedExactBankReuse({
    subjectId: "sub1",
    itemKind: "objective",
    working: {
      questionText: "Capital of Ghana is",
      options: [
        { label: "A", text: "Accra" },
        { label: "B", text: "Kumasi" },
      ],
      correctOptionLabel: "A",
      explanation: null,
      topicId: null,
      difficulty: null,
      sourceLabel: null,
    },
    matches: [{ targetType: "bank_question", questionId: "q1", preview: "Capital", kind: "exact" }],
    bankById: new Map([["q1", bank]]),
  });
  assert.equal(result.ok, true);
});

test("verifiedExactBankReuse rejects answer mismatch and possible-only matches", () => {
  const wrongAnswer = verifiedExactBankReuse({
    subjectId: "sub1",
    itemKind: "objective",
    working: {
      questionText: "Capital of Ghana is",
      options: [
        { label: "A", text: "Accra" },
        { label: "B", text: "Kumasi" },
      ],
      correctOptionLabel: "B",
      explanation: null,
      topicId: null,
      difficulty: null,
      sourceLabel: null,
    },
    matches: [{ targetType: "bank_question", questionId: "q1", preview: "Capital", kind: "exact" }],
    bankById: new Map([["q1", bank]]),
  });
  assert.deepEqual(wrongAnswer, { ok: false, reason: "answer_mismatch" });

  const possible = verifiedExactBankReuse({
    subjectId: "sub1",
    itemKind: "objective",
    working: {
      questionText: "Capital of Ghana is",
      options: [
        { label: "A", text: "Accra" },
        { label: "B", text: "Kumasi" },
      ],
      correctOptionLabel: "A",
      explanation: null,
      topicId: null,
      difficulty: null,
      sourceLabel: null,
    },
    matches: [{ targetType: "bank_question", questionId: "q1", preview: "Capital", kind: "possible", score: 0.9 }],
    bankById: new Map([["q1", bank]]),
  });
  assert.deepEqual(possible, { ok: false, reason: "no_exact" });
});

test("reuseStateLabel distinguishes saved reuse and new save", () => {
  assert.equal(
    reuseStateLabel({ reviewState: "saved", savedQuestionId: "q1", duplicateDecision: "link_existing", hasExactMatch: true }),
    "saved_from_import",
  );
  assert.equal(
    reuseStateLabel({ reviewState: "approved", savedQuestionId: null, duplicateDecision: null, hasExactMatch: true }),
    "awaiting_reuse",
  );
  assert.equal(
    reuseStateLabel({ reviewState: "approved", savedQuestionId: null, duplicateDecision: null, hasExactMatch: false }),
    "awaiting_new_save",
  );
});
