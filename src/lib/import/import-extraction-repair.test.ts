import assert from "node:assert/strict";
import test from "node:test";

import {
  applyDisplayNumberToWorking,
  mergeImportWorkingIntoPrevious,
  previewImportExtractionRepair,
  workingQuestionTextWithPreamble,
} from "./import-extraction-repair.ts";
import type { ImportBatchItemRecord } from "./import-batch-supabase.ts";

function item(partial: Partial<ImportBatchItemRecord> & Pick<ImportBatchItemRecord, "id">): ImportBatchItemRecord {
  return {
    batchId: "batch",
    sequence: 1,
    sourceNumber: 31,
    extracted: { sequence: 1, sourceNumber: 31 } as ImportBatchItemRecord["extracted"],
    working: {
      questionText: "Stem",
      options: [],
      correctOptionLabel: null,
      explanation: null,
      topicId: null,
      difficulty: null,
      sourceLabel: null,
    },
    answerConfirmed: false,
    warnings: [],
    resolvedWarnings: [],
    reviewState: "pending",
    duplicateMatches: [],
    duplicateDecision: null,
    linkedQuestionId: null,
    savedQuestionId: null,
    reviewHistory: [],
    heldForReview: false,
    updatedAt: "2026-01-01T00:00:00.000Z",
    itemKind: "objective",
    sectionId: null,
    theory: null,
    theoryExtracted: null,
    theoryCanSave: false,
    paperNumberOccupancy: null,
    ...partial,
  };
}

test("mergeImportWorkingIntoPrevious appends stem and unions options", () => {
  const previous = {
    questionText: "Open stem",
    options: [{ label: "A", text: "one" }],
    correctOptionLabel: "A",
    explanation: "why",
    topicId: null,
    difficulty: null,
    sourceLabel: null,
  };
  const current = {
    questionText: "False split body",
    options: [{ label: "B", text: "two" }],
    correctOptionLabel: null,
    explanation: null,
    topicId: null,
    difficulty: null,
    sourceLabel: null,
  };
  const merged = mergeImportWorkingIntoPrevious(previous, current);
  assert.equal(merged.questionText, "Open stem\n\nFalse split body");
  assert.deepEqual(merged.options.map((row) => row.label), ["A", "B"]);
  assert.equal(merged.correctOptionLabel, "A");
});

test("preview merge_previous requires an open previous item", () => {
  const current = item({
    id: "current",
    working: { ...item({ id: "x" }).working, questionText: "Extra" },
  });
  const blocked = previewImportExtractionRepair({
    action: "merge_previous",
    item: current,
    previous: null,
  });
  assert.equal(blocked.ok, false);
  if (blocked.ok) return;
  assert.equal(blocked.code, "no_previous");

  const previous = item({ id: "prev", sequence: 1, sourceNumber: 30 });
  const ok = previewImportExtractionRepair({ action: "merge_previous", item: current, previous });
  assert.equal(ok.ok, true);
  if (!ok.ok) return;
  assert.match(ok.preview.questionTextPreview, /Extra/);
});

test("display number is stored in working without touching sourceNumber", () => {
  const working = applyDisplayNumberToWorking(
    {
      questionText: "Q",
      options: [],
      correctOptionLabel: null,
      explanation: null,
      topicId: null,
      difficulty: null,
      sourceLabel: null,
    },
    99,
  );
  assert.equal(working.displayNumber, 99);
  assert.equal(
    workingQuestionTextWithPreamble({ ...working, sectionPreamble: "Read carefully." }),
    "Read carefully.\n\nQ",
  );
});