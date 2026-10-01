import assert from "node:assert/strict";
import test from "node:test";

import {
  canApproveItem,
  canBulkConfirmAnswer,
  exactDuplicateKey,
  hasBlockingImportWarnings,
  importUiStatus,
  normalizeImportText,
  workingFromExtracted,
} from "./batch-rules.ts";
import type { ExtractedQuestion } from "./docx/extract.ts";

function question(partial: Partial<ExtractedQuestion>): ExtractedQuestion {
  return {
    sequence: 1,
    sourceNumber: 1,
    sourceLabel: "1.",
    numbering: "word_list",
    stem: "Stem",
    statements: [],
    questionText: "Stem",
    options: [
      { label: "A", text: "One", paragraph: 2, evidence: [] },
      { label: "B", text: "Two", paragraph: 3, evidence: ["bold"] },
    ],
    answer: { status: "candidate", label: "B", optionIndex: 1, basis: "formatting", evidence: "Bold option" },
    explanation: "Because.",
    metadata: {},
    paragraphs: { question: 1, all: [1, 2, 3] },
    unsupported: [],
    warnings: [],
    reviewStatus: "needs_confirmation",
    ...partial,
  };
}

test("working preserves extracted text separately from later edits", () => {
  const working = workingFromExtracted(question({}));
  assert.equal(working.correctOptionLabel, "B");
  working.questionText = "Edited";
  assert.notEqual(working.questionText, question({}).questionText);
});

test("bulk confirm only applies to structurally valid confirmation items", () => {
  assert.equal(canBulkConfirmAnswer(question({})), true);
  assert.equal(canBulkConfirmAnswer(question({ answer: { status: "missing", label: null, optionIndex: null, basis: null, evidence: "" } })), false);
  assert.equal(canBulkConfirmAnswer(question({ warnings: [{ code: "missing_answer_candidate", severity: "error", message: "x" }] })), false);
});

test("duplicate keys ignore punctuation and rich-text markers", () => {
  const left = exactDuplicateKey("sub", "**Hello** world?", [{ label: "A", text: "Yes" }]);
  const right = exactDuplicateKey("sub", "hello world", [{ label: "A", text: "yes" }]);
  assert.equal(left, right);
  assert.notEqual(normalizeImportText("A.B"), normalizeImportText("AB"));
});

test("blocking warnings require resolution before approval", () => {
  assert.equal(
    hasBlockingImportWarnings(
      [{ code: "missing_answer_candidate", severity: "error", message: "x" }],
      [],
    ),
    true,
  );
  assert.equal(
    hasBlockingImportWarnings(
      [{ code: "missing_answer_candidate", severity: "error", message: "x" }],
      ["missing_answer_candidate"],
    ),
    false,
  );
});

test("duplicate matches require an explicit decision", () => {
  const base = {
    reviewState: "approved" as const,
    answerConfirmed: true,
    duplicateDecision: null,
    linkedQuestionId: null,
    duplicateMatches: [{
      targetType: "bank_question" as const,
      questionId: "q1",
      preview: "Dup",
      kind: "exact" as const,
    }],
    warnings: [],
    resolvedWarnings: [],
    working: workingFromExtracted(question({})),
  };
  assert.equal(canApproveItem(base), false);
  assert.equal(canApproveItem({ ...base, duplicateDecision: "new" }), true);
});

test("ui statuses map review states", () => {
  assert.equal(importUiStatus({ reviewState: "saved", answerConfirmed: true }), "saved");
  assert.equal(importUiStatus({ reviewState: "excluded", answerConfirmed: false }), "skipped");
  assert.equal(importUiStatus({ reviewState: "approved", answerConfirmed: true }), "ready");
  assert.equal(importUiStatus({ reviewState: "pending", answerConfirmed: false }), "needs_review");
});
