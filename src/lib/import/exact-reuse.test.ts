import assert from "node:assert/strict";
import test from "node:test";

import {
  paperOccupancyReadyState,
  reuseStateLabel,
  verifiedExactBankReuse,
  type BankReuseCandidate,
} from "./exact-reuse.ts";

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

const theoryReuse = {
  parts: "a|define separation|2::b|give two examples|3",
  solutions: "|model answer text",
  rubric: "|names a duty|2",
  assets: "",
};

const theoryBank: BankReuseCandidate = {
  id: "t1",
  subjectId: "sub1",
  questionType: "theory",
  questionText: "Explain the separation of powers",
  options: [],
  correctOptionLabel: null,
  preview: "Explain the separation of powers",
  theoryPartSignature: "a|Define separation::b|Give two examples",
  theoryReuse,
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

test("verifiedExactBankReuse accepts matching theory prompts", () => {
  const result = verifiedExactBankReuse({
    subjectId: "sub1",
    itemKind: "theory",
    working: {
      questionText: "Explain the separation of powers",
      options: [],
      correctOptionLabel: null,
    },
    matches: [{ targetType: "bank_question", questionId: "t1", preview: "Explain", kind: "exact" }],
    bankById: new Map([["t1", theoryBank]]),
    theoryPartSignature: "a|Define separation::b|Give two examples",
    theoryReuse,
  });
  assert.equal(result.ok, true);
});

test("verifiedExactBankReuse rejects theory stem or parts mismatch", () => {
  const stem = verifiedExactBankReuse({
    subjectId: "sub1",
    itemKind: "theory",
    working: {
      questionText: "Different theory prompt",
      options: [],
      correctOptionLabel: null,
    },
    matches: [{ targetType: "bank_question", questionId: "t1", preview: "Explain", kind: "exact" }],
    bankById: new Map([["t1", theoryBank]]),
    theoryReuse,
  });
  assert.deepEqual(stem, { ok: false, reason: "stem_mismatch" });

  const parts = verifiedExactBankReuse({
    subjectId: "sub1",
    itemKind: "theory",
    working: {
      questionText: "Explain the separation of powers",
      options: [],
      correctOptionLabel: null,
    },
    matches: [{ targetType: "bank_question", questionId: "t1", preview: "Explain", kind: "exact" }],
    bankById: new Map([["t1", theoryBank]]),
    theoryPartSignature: "a|Other part",
    theoryReuse: { ...theoryReuse, parts: "a|other part|2" },
  });
  assert.deepEqual(parts, { ok: false, reason: "parts_mismatch" });
});

test("verifiedExactBankReuse rejects theory answer marks and figure mismatches", () => {
  const answer = verifiedExactBankReuse({
    subjectId: "sub1",
    itemKind: "theory",
    working: {
      questionText: "Explain the separation of powers",
      options: [],
      correctOptionLabel: null,
    },
    matches: [{ targetType: "bank_question", questionId: "t1", preview: "Explain", kind: "exact" }],
    bankById: new Map([["t1", theoryBank]]),
    theoryPartSignature: "a|Define separation::b|Give two examples",
    theoryReuse: { ...theoryReuse, solutions: "|different answer" },
  });
  assert.deepEqual(answer, { ok: false, reason: "answer_mismatch" });

  const marks = verifiedExactBankReuse({
    subjectId: "sub1",
    itemKind: "theory",
    working: {
      questionText: "Explain the separation of powers",
      options: [],
      correctOptionLabel: null,
    },
    matches: [{ targetType: "bank_question", questionId: "t1", preview: "Explain", kind: "exact" }],
    bankById: new Map([["t1", theoryBank]]),
    theoryPartSignature: "a|Define separation::b|Give two examples",
    theoryReuse: { ...theoryReuse, rubric: "|names a duty|5" },
  });
  assert.deepEqual(marks, { ok: false, reason: "marks_mismatch" });

  const figure = verifiedExactBankReuse({
    subjectId: "sub1",
    itemKind: "theory",
    working: {
      questionText: "Explain the separation of powers",
      options: [],
      correctOptionLabel: null,
    },
    matches: [{ targetType: "bank_question", questionId: "t1", preview: "Explain", kind: "exact" }],
    bankById: new Map([["t1", theoryBank]]),
    theoryPartSignature: "a|Define separation::b|Give two examples",
    theoryReuse: { ...theoryReuse, assets: "batch/assets/fig-a.png" },
  });
  assert.deepEqual(figure, { ok: false, reason: "figure_mismatch" });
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

test("paperOccupancyReadyState gates unresolved collisions", () => {
  assert.equal(paperOccupancyReadyState(null, null), null);
  assert.equal(
    paperOccupancyReadyState({ questionId: "t1", preview: "Explain", contentMatch: true }, null),
    "awaiting_reuse",
  );
  assert.equal(
    paperOccupancyReadyState({ questionId: "t1", preview: "Other", contentMatch: false }, null),
    "number_occupied",
  );
  assert.equal(
    paperOccupancyReadyState({ questionId: "t1", preview: "Explain", contentMatch: true }, "link_existing"),
    null,
  );
});
