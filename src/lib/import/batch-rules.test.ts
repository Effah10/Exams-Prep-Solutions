import assert from "node:assert/strict";
import test from "node:test";

import {
  answerContentChanged,
  batchProgress,
  canApproveItem,
  canBulkConfirmAnswer,
  canBulkConfirmImportItem,
  workingMatchesExtractedCandidate,
  exactDuplicateKey,
  hasBlockingImportWarnings,
  importDocumentKind,
  importPaperTypeConflict,
  importResolvedPaperTypeConflict,
  importListBadge,
  importListProgress,
  importListStatus,
  importUiStatus,
  importWorkspaceLifecycle,
  importLifecycleBadge,
  importLifecyclePrimaryAction,
  importLifecycleFilterBucket,
  importEmptyProgressKind,
  importAssetObjectPath,
  importSavedQuestionsFullyAttached,
  normalizeImportText,
  objectiveSaveAcknowledgements,
  relocateImportAsset,
  replaceStatementLabel,
  statementLabelInQuestion,
  workingFromExtracted,
} from "./batch-rules.ts";
import type { ExtractedQuestion } from "./docx/extract.ts";

test("objective save leaves stored figure and paragraph resolutions out of acknowledgement requests", () => {
  assert.deepEqual(objectiveSaveAcknowledgements([
    "unsupported_content:143", "unsupported_content", "manual_numbering:89",
    "theory_prompt_in_option", " theory_prompt_in_option ", "too_few_options",
  ]), ["theory_prompt_in_option", "too_few_options"]);
});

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
    assets: [],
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

test("working match requires unchanged extracted candidate content", () => {
  const extracted = question({});
  const working = workingFromExtracted(extracted);
  assert.equal(workingMatchesExtractedCandidate(working, extracted), true);
  assert.equal(workingMatchesExtractedCandidate({ ...working, correctOptionLabel: "A" }, extracted), false);
  assert.equal(
    workingMatchesExtractedCandidate(
      { ...working, options: working.options.map((option) => option.label === "A" ? { ...option, text: "Changed" } : option) },
      extracted,
    ),
    false,
  );
  assert.equal(
    workingMatchesExtractedCandidate(
      { ...working, questionText: `${working.questionText}\n\n![Diagram for Q20](eps-asset:batch/assets/item/image.png)` },
      extracted,
    ),
    true,
  );
  assert.equal(
    workingMatchesExtractedCandidate(
      { ...working, questionText: `${working.questionText}\n\nThe stem was rewritten.` },
      extracted,
    ),
    false,
  );
});

test("import item bulk confirm follows review state and blocking warnings", () => {
  const extracted = question({});
  const working = workingFromExtracted(extracted);
  const base = {
    reviewState: "pending" as const,
    answerConfirmed: false,
    working,
    extracted,
    warnings: [] as ExtractedQuestion["warnings"],
    resolvedWarnings: [] as string[],
    itemKind: "objective" as const,
  };
  assert.equal(canBulkConfirmImportItem(base), true);
  assert.equal(canBulkConfirmImportItem({ ...base, answerConfirmed: true }), false);
  assert.equal(canBulkConfirmImportItem({ ...base, reviewState: "saved" }), false);
  assert.equal(canBulkConfirmImportItem({ ...base, itemKind: "theory" }), false);
  // missing_answer_candidate alone does not block bulk confirm; answer candidate matching still required.
  assert.equal(
    canBulkConfirmImportItem({ ...base, warnings: [{ code: "missing_answer_candidate", severity: "error", message: "x" }] }),
    true,
  );
  assert.equal(
    canBulkConfirmImportItem({ ...base, warnings: [{ code: "unsupported_content", severity: "error", message: "x" }] }),
    false,
  );
  assert.equal(
    canBulkConfirmImportItem({
      ...base,
      working: {
        ...working,
        options: [
          { label: "B", text: "one" },
          { label: "C", text: "two" },
          { label: "A", text: "three" },
          { label: "B", text: "four" },
        ],
      },
    }),
    false,
  );
});

test("duplicate keys ignore punctuation and rich-text markers", () => {
  const left = exactDuplicateKey("sub", "**Hello** world?", [{ label: "A", text: "Yes" }]);
  const right = exactDuplicateKey("sub", "hello world", [{ label: "A", text: "yes" }]);
  assert.equal(left, right);
  assert.notEqual(normalizeImportText("A.B"), normalizeImportText("AB"));
});

test("blocking warnings require resolution before approval", () => {
  // missing_answer_candidate is not a shared blocking warning (migration 107); answer gates are separate.
  assert.equal(
    hasBlockingImportWarnings(
      [{ code: "missing_answer_candidate", severity: "error", message: "x" }],
      [],
    ),
    false,
  );
  assert.equal(
    hasBlockingImportWarnings(
      [{ code: "unsupported_content", severity: "error", message: "x" }],
      [],
    ),
    true,
  );
  assert.equal(
    hasBlockingImportWarnings(
      [{ code: "unsupported_content", severity: "error", message: "x" }],
      ["unsupported_content"],
    ),
    false,
  );
  // Explanation mismatch / displacement warnings must still block (migration 109).
  assert.equal(
    hasBlockingImportWarnings(
      [{ code: "explanation_mismatch_suspected", severity: "warning", message: "x" }],
      [],
    ),
    true,
  );
  assert.equal(
    hasBlockingImportWarnings(
      [{ code: "explanation_mismatch_suspected", severity: "warning", message: "x" }],
      ["explanation_mismatch_suspected"],
    ),
    false,
  );
  assert.equal(
    hasBlockingImportWarnings(
      [{ code: "missing_explanation", severity: "warning", message: "x" }],
      [],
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

test("explanation edits do not count as answer-content changes", () => {
  const before = workingFromExtracted(question({}));
  const explained = { ...before, explanation: "Added later." };
  assert.equal(answerContentChanged(before, explained), false);
  assert.equal(answerContentChanged(before, { ...before, questionText: "Changed?" }), true);
  assert.equal(answerContentChanged(before, { ...before, correctOptionLabel: "A" }), true);
  assert.equal(
    answerContentChanged(before, {
      ...before,
      options: before.options.map((option) => option.label === "A" ? { ...option, text: "2 + 2" } : option),
    }),
    true,
  );
  const plus = { ...before, options: before.options.map((option) => option.label === "A" ? { ...option, text: "2 + 2" } : option) };
  const minus = { ...before, options: before.options.map((option) => option.label === "A" ? { ...option, text: "2 − 2" } : option) };
  assert.equal(answerContentChanged(plus, minus), true);
});

test("a batch with items still in review is not shown as completed", () => {
  assert.equal(importListStatus("completed", { total: 50, saved: 48, skipped: 0, ready: 0, needs: 2 }), "in_review");
  assert.equal(importListStatus("in_review", { total: 2, saved: 2, skipped: 0, ready: 0, needs: 0 }), "completed");
  assert.equal(importListStatus("abandoned", { total: 2, saved: 0, skipped: 0, ready: 0, needs: 2 }), "abandoned");
});

test("shared workspace lifecycle drives badge, filter and primary action", () => {
  const saved = { total: 50, saved: 50, skipped: 0, ready: 0, needs: 0 };
  assert.equal(
    importWorkspaceLifecycle({
      storedStatus: "completed",
      progress: saved,
      hasPaperLink: true,
      questionsAttachedToPaper: false,
    }),
    "saved_unlinked",
  );
  assert.equal(importLifecycleBadge("saved_unlinked"), "drafts_saved");
  assert.equal(importLifecyclePrimaryAction("saved_unlinked"), "link_paper");
  assert.equal(importLifecycleFilterBucket("saved_unlinked"), "completed");

  assert.equal(
    importWorkspaceLifecycle({
      storedStatus: "completed",
      progress: saved,
      hasPaperLink: true,
      questionsAttachedToPaper: true,
      paperStatus: "draft",
    }),
    "saved_linked",
  );
  assert.equal(importLifecyclePrimaryAction("saved_linked"), "open_paper");

  assert.equal(
    importWorkspaceLifecycle({
      storedStatus: "completed",
      progress: saved,
      hasPaperLink: true,
      questionsAttachedToPaper: true,
      paperStatus: "published",
    }),
    "published",
  );
  assert.equal(importLifecyclePrimaryAction("published"), "view_paper");

  assert.equal(
    importWorkspaceLifecycle({
      storedStatus: "completed",
      progress: { total: 50, saved: 48, skipped: 0, ready: 0, needs: 2 },
      hasPaperLink: true,
      questionsAttachedToPaper: true,
      paperStatus: "published",
    }),
    "in_review",
  );
  assert.equal(importLifecyclePrimaryAction("in_review"), "resume");

  assert.equal(
    importEmptyProgressKind({
      storedStatus: "in_review",
      documentRole: "answers",
      answerEntryCount: 50,
      progress: { total: 0, saved: 0, skipped: 0, ready: 0, needs: 0 },
    }),
    "answers_only",
  );

  assert.equal(
    importSavedQuestionsFullyAttached({
      batchPaperId: "paper-a",
      sectionPapers: new Map(),
      membersByPaper: new Map([["paper-a", new Set(["q1"])]]),
      items: [
        { reviewState: "saved", savedQuestionId: "q1", linkedQuestionId: null, sectionId: null },
        { reviewState: "saved", savedQuestionId: "q2", linkedQuestionId: null, sectionId: null },
      ],
    }),
    false,
  );
  assert.equal(
    importSavedQuestionsFullyAttached({
      batchPaperId: "paper-a",
      sectionPapers: new Map([["sec-t", "paper-t"]]),
      membersByPaper: new Map([
        ["paper-a", new Set(["q1"])],
        ["paper-t", new Set(["q2"])],
      ]),
      items: [
        { reviewState: "saved", savedQuestionId: "q1", linkedQuestionId: null, sectionId: null },
        { reviewState: "saved", savedQuestionId: null, linkedQuestionId: "q2", sectionId: "sec-t" },
      ],
    }),
    true,
  );
});

test("import list badges, document kind and progress stay short", () => {
  assert.equal(importListBadge("in_review"), "in_review");
  assert.equal(importListBadge("uploaded"), "in_review");
  assert.equal(importListBadge("completed"), "drafts_saved");
  assert.equal(importListBadge("failed"), "failed");
  assert.equal(importListBadge("abandoned"), "removed");
  assert.equal(importDocumentKind(["objective", "theory"], "theory"), "mixed");
  assert.equal(importDocumentKind(["theory"], null), "theory");
  assert.equal(importDocumentKind([], "objective"), "objective");
  assert.equal(importDocumentKind([], null), null);
  assert.equal(importPaperTypeConflict("mixed", "objective"), "objective_vs_mixed");
  assert.equal(importPaperTypeConflict("objective", "theory"), "objective_vs_theory");
  assert.equal(importPaperTypeConflict("mixed", "mixed"), "none");
  assert.equal(
    importResolvedPaperTypeConflict({
      documentKind: "mixed",
      batchPaperType: "objective",
      sections: [
        { kind: "objective", paperType: "objective" },
        { kind: "theory", paperType: "theory" },
      ],
    }),
    "none",
  );
  assert.equal(
    importResolvedPaperTypeConflict({
      documentKind: "mixed",
      batchPaperType: "objective",
      sections: [
        { kind: "objective", paperType: "objective" },
        { kind: "theory", paperType: null },
      ],
    }),
    "objective_vs_mixed",
  );
  assert.equal(importListProgress({ total: 10, saved: 6, skipped: 0, ready: 0, needs: 4 }), "needs");
  assert.equal(importListProgress({ total: 10, saved: 10, skipped: 0, ready: 0, needs: 0 }), "drafts");
  assert.equal(importListProgress({ total: 0, saved: 0, skipped: 0, ready: 0, needs: 0 }), "none");
});

function statusItem(partial: Partial<Parameters<typeof importUiStatus>[0]> = {}): Parameters<typeof importUiStatus>[0] {
  return {
    reviewState: "approved",
    answerConfirmed: true,
    warnings: [],
    resolvedWarnings: [],
    duplicateMatches: [],
    duplicateDecision: null,
    linkedQuestionId: null,
    working: {
      correctOptionLabel: "B",
      options: [
        { label: "A", text: "one" },
        { label: "B", text: "two" },
        { label: "C", text: "three" },
        { label: "D", text: "four" },
      ],
    },
    ...partial,
  };
}

test("ui statuses use the same readiness as the save function", () => {
  assert.equal(importUiStatus(statusItem({ reviewState: "saved" })), "saved");
  assert.equal(importUiStatus(statusItem({ reviewState: "excluded" })), "skipped");
  assert.equal(importUiStatus(statusItem()), "ready");
  assert.equal(importUiStatus(statusItem({ reviewState: "pending" })), "ready");
  assert.equal(importUiStatus(statusItem({ answerConfirmed: false })), "needs_review");
  assert.equal(importUiStatus(statusItem({ working: { correctOptionLabel: " " } })), "needs_review");
  const missingExplanation = [{ code: "missing_explanation", severity: "info" }];
  assert.equal(importUiStatus(statusItem({ warnings: missingExplanation })), "ready");
  assert.equal(importUiStatus(statusItem({ warnings: [{ code: "manual_numbering", severity: "info" }] })), "ready");
  assert.equal(importUiStatus(statusItem({ warnings: [{ code: "explanation_reused", severity: "info" }] })), "ready");
  const displaced = [{ code: "explanation_possibly_displaced", severity: "warning" }];
  assert.equal(importUiStatus(statusItem({ warnings: displaced })), "needs_review");
  assert.equal(importUiStatus(statusItem({ warnings: displaced, resolvedWarnings: ["explanation_possibly_displaced"] })), "ready");
  const theoryLikeOption = [{ code: "theory_prompt_in_option", severity: "warning" }];
  assert.equal(importUiStatus(statusItem({ warnings: theoryLikeOption })), "needs_review");
  assert.equal(importUiStatus(statusItem({ warnings: theoryLikeOption, resolvedWarnings: ["theory_prompt_in_option"] })), "ready");
  const legacyWarnings = [
    { code: "manual_numbering", severity: "error" },
    { code: "theory_prompt_in_option", severity: "error" },
  ];
  assert.equal(importUiStatus(statusItem({ warnings: legacyWarnings })), "needs_review");
  assert.equal(importUiStatus(statusItem({
    warnings: legacyWarnings,
    resolvedWarnings: ["theory_prompt_in_option"],
  })), "ready");
  assert.equal(importUiStatus(statusItem({ warnings: [{ code: "style_note", severity: "warning" }] })), "ready");
  assert.equal(
    importUiStatus(statusItem({ warnings: [{ code: "statement_labels_irregular", severity: "warning" }] })),
    "ready",
  );
  const matches = [{ targetType: "bank_question", questionId: "q1" }];
  assert.equal(importUiStatus(statusItem({ duplicateMatches: matches })), "needs_review");
  assert.equal(importUiStatus(statusItem({ duplicateMatches: matches, duplicateDecision: "new" })), "ready");
  assert.equal(importUiStatus(statusItem({ duplicateMatches: matches, duplicateDecision: "link_existing" })), "needs_review");
});

test("batch progress counts every item exactly once", () => {
  const items = [
    statusItem({ reviewState: "saved" }),
    statusItem({ reviewState: "excluded" }),
    statusItem(),
    statusItem({ answerConfirmed: false }),
    statusItem({ reviewState: "pending", answerConfirmed: false }),
  ];
  const progress = batchProgress(items);
  assert.deepEqual(progress, { total: 5, needs: 2, ready: 1, saved: 1, skipped: 1 });
  assert.equal(progress.needs + progress.ready + progress.saved + progress.skipped, progress.total);
});

test("recovered asset paths do not double the file extension", () => {
  const batch = "11111111-1111-1111-1111-111111111111";
  const item = "22222222-2222-2222-2222-222222222222";
  assert.equal(
    importAssetObjectPath(batch, item, "143:rId9:word/media/image1.png", "image/png"),
    `${batch}/assets/${item}/143_rId9_word_media_image1.png`,
  );
  assert.equal(importAssetObjectPath(batch, item, "photo", "image/jpeg").endsWith("/photo.jpg"), true);
});

test("statement labels can be corrected in the working question without touching other lines", () => {
  const text = "Soil air\n\nI1. It is for respiration\nIII. It contains nitrogen";
  assert.equal(statementLabelInQuestion(text, "It is for respiration", "I1"), "I1");
  const next = replaceStatementLabel(text, "It is for respiration", "I1", "II");
  assert.match(next, /^Soil air\n\nII\. It is for respiration\nIII\. It contains nitrogen$/);
  assert.equal(replaceStatementLabel(next, "It contains nitrogen", "III", "III"), next);
});

test("an image role change moves only that figure marker", () => {
  const working = {
    questionText: "The diagram below illustrates a mirror.",
    options: [{ label: "A", text: "20" }, { label: "B", text: "40" }],
    correctOptionLabel: "B",
    explanation: "Angle of reflection.",
    topicId: null,
    difficulty: null,
    sourceLabel: "20",
    assets: [{
      id: "mirror",
      paragraph: 143,
      role: "explanation" as const,
      alt: "Diagram for Q20",
      mime: "image/png",
      sourcePath: "word/media/image1.png",
      storagePath: "batch/assets/item/image1.png",
      recovered: true,
    }],
  };
  const moved = relocateImportAsset(working, "mirror", "question");
  assert.equal(moved.assets?.[0]?.role, "question");
  assert.match(moved.questionText, /eps-asset:batch\/assets\/item\/image1\.png/);
  assert.equal(moved.explanation, "Angle of reflection.");
  assert.equal(moved.correctOptionLabel, "B");
  const back = relocateImportAsset(moved, "mirror", "explanation");
  assert.equal(back.questionText, working.questionText);
  assert.match(back.explanation ?? "", /eps-asset:batch\/assets\/item\/image1\.png/);
});
