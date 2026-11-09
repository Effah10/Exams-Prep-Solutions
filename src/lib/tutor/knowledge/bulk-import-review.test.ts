import assert from "node:assert/strict";
import test from "node:test";

import {
  applyTutorBulkDefaultsToReview,
  applyTutorBulkKindToReviews,
  emptyTutorBulkReviewFields,
  formatYearHintNote,
  retrievalLevelFromSuggestion,
  TUTOR_BULK_IMPORT_SCOPE_DEFAULTS,
  tutorBulkKindConflict,
  tutorBulkReviewAttentionReasons,
  tutorBulkReviewCanPersistWorkspace,
  tutorBulkReviewNeedsAttention,
  yearHintFromSuggestion,
} from "./bulk-import-review.ts";

test("scope defaults fill unset fields only", () => {
  const row = emptyTutorBulkReviewFields();
  row.countryCode = "";
  row.curriculumCode = "";
  row.levelCode = "";
  row.languageCode = "";
  row.documentTitle = "Kept title";
  const applied = applyTutorBulkDefaultsToReview(row, {
    ...TUTOR_BULK_IMPORT_SCOPE_DEFAULTS,
    documentTitle: "Should not win",
    provenanceLabel: "Client supplied learning material",
  });
  assert.equal(applied.documentTitle, "Kept title");
  assert.equal(applied.countryCode, "GH");
  assert.equal(applied.curriculumCode, "wassce");
  assert.equal(applied.levelCode, "shs");
  assert.equal(applied.languageCode, "en");
  assert.equal(applied.provenanceLabel, "Client supplied learning material");
  assert.equal(tutorBulkReviewCanPersistWorkspace(applied), true);
  assert.equal(tutorBulkReviewNeedsAttention(applied), true);
});

test("year hints stay outside retrieval level", () => {
  assert.equal(retrievalLevelFromSuggestion("shs1"), "shs");
  assert.equal(yearHintFromSuggestion("shs1"), "1");
  assert.equal(formatYearHintNote("2", ""), "SHS Year 2.");
  assert.equal(formatYearHintNote("2", "Year 2 already"), "Year 2 already");
});

test("attention flags cover subject and material type gaps", () => {
  const row = emptyTutorBulkReviewFields();
  row.documentTitle = "Notes";
  row.subjectMapping = "unsupported";
  row.resourceKind = "";
  assert.equal(tutorBulkReviewNeedsAttention(row), true);
  assert.deepEqual(tutorBulkReviewAttentionReasons(row), ["subject", "kind", "provenance"]);
});

test("material type apply can preserve mixed kinds or warn on replace", () => {
  const conflict = tutorBulkKindConflict(
    [{ resourceKind: "teaching_explanation" }, { resourceKind: "exercise" }],
    "teaching_explanation",
    "set",
  );
  assert.equal(conflict.conflict, true);
  assert.deepEqual(conflict.existingKinds.sort(), ["exercise", "teaching_explanation"]);
  const preserved = applyTutorBulkKindToReviews(
    {
      a: { ...emptyTutorBulkReviewFields(), resourceKind: "exercise" },
      b: { ...emptyTutorBulkReviewFields(), resourceKind: "answer_key" },
    },
    ["a", "b"],
    "teaching_explanation",
    "preserve",
  );
  assert.equal(preserved.a.resourceKind, "exercise");
  assert.equal(preserved.b.resourceKind, "answer_key");

  const replaced = applyTutorBulkKindToReviews(
    {
      a: { ...emptyTutorBulkReviewFields(), resourceKind: "exercise", kindConfidence: "low" },
      b: { ...emptyTutorBulkReviewFields(), resourceKind: "answer_key", kindConfidence: "low" },
    },
    ["a", "b"],
    "teaching_explanation",
    "set",
  );
  assert.equal(replaced.a.resourceKind, "teaching_explanation");
  assert.equal(replaced.a.kindConfidence, "high");
  assert.equal(replaced.b.resourceKind, "teaching_explanation");
});

test("client provenance clears provenance attention without inventing WAEC", () => {
  const row = emptyTutorBulkReviewFields();
  row.documentTitle = "Social Studies Section 7";
  row.subjectId = "subj";
  row.subjectMapping = "matched";
  row.resourceKind = "teaching_explanation";
  row.kindConfidence = "high";
  row.provenanceLabel = "";
  assert.equal(tutorBulkReviewNeedsAttention(row), true);
  const filled = applyTutorBulkDefaultsToReview(row, {
    provenanceLabel: "Client supplied learning material",
  });
  assert.equal(filled.provenanceLabel, "Client supplied learning material");
  assert.equal(tutorBulkReviewNeedsAttention(filled), false);
  const shared = applyTutorBulkDefaultsToReview(filled, {
    provenanceLabel: "Shared provider pack",
  });
  assert.equal(shared.provenanceLabel, "Shared provider pack");
  const kept = applyTutorBulkDefaultsToReview(
    { ...filled, provenanceLabel: "EPS" },
    { provenanceLabel: "Shared provider pack" },
  );
  assert.equal(kept.provenanceLabel, "EPS");
});
