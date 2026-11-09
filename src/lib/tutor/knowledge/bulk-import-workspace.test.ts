import assert from "node:assert/strict";
import test from "node:test";

import { createTutorBulkImportItem, type TutorBulkImportItem } from "./bulk-import.ts";
import { emptyTutorBulkReviewFields, type TutorBulkReviewFields } from "./bulk-import-review.ts";
import {
  filterTutorBulkReviewItems,
  paginateTutorBulkItems,
  partitionTutorBulkWorkspace,
  tutorBulkClearableSelection,
  tutorBulkItemBadges,
  TUTOR_BULK_REVIEW_PAGE_SIZE,
} from "./bulk-import-workspace.ts";

function item(localId: string, patch: Partial<TutorBulkImportItem> = {}): TutorBulkImportItem {
  return {
    ...createTutorBulkImportItem({ localId, filename: `${localId}.pdf`, byteSize: 1200 }),
    ...patch,
    localId,
  };
}

function readyReview(patch: Partial<TutorBulkReviewFields> = {}): TutorBulkReviewFields {
  return {
    ...emptyTutorBulkReviewFields(),
    documentTitle: "Integrated Science",
    subjectId: "subject-science",
    resourceKind: "teaching_explanation",
    provenanceLabel: "Client supplied learning material",
    subjectMapping: "matched",
    kindConfidence: "high",
    ...patch,
  };
}

test("workspace partition keeps queue, review and completed apart", () => {
  const queued = item("queued", { status: "queued" });
  const uploading = item("uploading", { status: "uploading" });
  const failed = item("failed", { status: "failed", errorCode: "generic" });
  const cancelled = item("cancelled", { status: "cancelled" });
  const staged = item("staged", { status: "staged", originalId: "orig-staged" });
  const incomplete = item("incomplete", {
    status: "incomplete",
    originalId: "orig-incomplete",
    pageCount: 80,
    extractedPageEnd: 40,
    pendingPageStart: 41,
  });
  const duplicate = item("duplicate", { status: "duplicate", originalId: "orig-dup", identicalReuse: true });
  const approvedStaged = item("approved-staged", { status: "staged", originalId: "orig-ok", approved: true });
  const approvedDuplicate = item("approved-dup", { status: "duplicate", originalId: "orig-dup-2", approved: true });

  const parts = partitionTutorBulkWorkspace([
    queued,
    uploading,
    failed,
    cancelled,
    staged,
    incomplete,
    duplicate,
    approvedStaged,
    approvedDuplicate,
  ]);

  assert.deepEqual(parts.queue.map((row) => row.localId), ["queued", "uploading", "failed", "cancelled"]);
  assert.deepEqual(parts.review.map((row) => row.localId), ["staged", "incomplete", "duplicate"]);
  assert.deepEqual(parts.completed.map((row) => row.localId), ["approved-staged", "approved-dup"]);
});

test("badges use amber, red and green for attention, failure and ready rows", () => {
  const failed = item("failed", { status: "failed" });
  assert.deepEqual(tutorBulkItemBadges(failed, readyReview()), [{ key: "failed", tone: "red" }]);

  const approved = item("approved", { status: "staged", approved: true });
  assert.deepEqual(tutorBulkItemBadges(approved, readyReview()), [{ key: "approved", tone: "green" }]);

  const incomplete = item("partial", {
    status: "incomplete",
    pendingPageStart: 41,
    pageCount: 80,
    extractedPageEnd: 40,
    originalId: "orig-partial",
  });
  assert.deepEqual(
    tutorBulkItemBadges(incomplete, readyReview()),
    [{ key: "pages_remaining", tone: "amber", remaining: 40 }],
  );

  const unverified = item("unverified", { status: "incomplete", originalId: "orig-unverified" });
  assert.deepEqual(
    tutorBulkItemBadges(unverified, readyReview()),
    [{ key: "unverified", tone: "amber" }],
  );

  const finished = item("finished", {
    status: "incomplete",
    pendingPageStart: 41,
    pageCount: 40,
    extractedPageEnd: 40,
    originalId: "orig-finished",
  });
  assert.deepEqual(tutorBulkItemBadges(finished, readyReview()), [{ key: "ready", tone: "green" }]);

  const conflict = item("conflict", { status: "staged" });
  assert.deepEqual(
    tutorBulkItemBadges(conflict, readyReview({ subjectMapping: "conflict" })),
    [{ key: "conflict", tone: "amber" }],
  );

  const disabled = item("disabled", { status: "staged" });
  assert.deepEqual(
    tutorBulkItemBadges(disabled, readyReview({ subjectId: "", subjectMapping: "not_tutor_enabled" })),
    [{ key: "not_tutor_enabled", tone: "amber" }],
  );

  const missing = item("missing", { status: "staged" });
  const missingBadges = tutorBulkItemBadges(missing, readyReview({ subjectId: "", subjectMapping: "unmatched" }));
  assert.equal(missingBadges.some((badge) => badge.key === "subject_required" && badge.tone === "amber"), true);

  const lowKind = item("kind", { status: "staged" });
  const lowBadges = tutorBulkItemBadges(lowKind, readyReview({ kindConfidence: "low" }));
  assert.equal(lowBadges.some((badge) => badge.key === "confirm_kind" && badge.tone === "amber"), true);

  const ready = item("ready", { status: "staged" });
  assert.deepEqual(tutorBulkItemBadges(ready, readyReview()), [{ key: "ready", tone: "green" }]);

  const untouched = item("untouched", { status: "staged" });
  assert.deepEqual(tutorBulkItemBadges(untouched, undefined), [{ key: "ready", tone: "muted" }]);
});

test("review filters match search, subject and attention without dropping other rows from the source", () => {
  const science = item("science", { status: "staged", filename: "integrated-science.pdf" });
  const maths = item("maths", { status: "staged", filename: "core-mathematics.pdf" });
  const partial = item("partial", {
    status: "incomplete",
    filename: "chemistry-notes.pdf",
    pendingPageStart: 41,
  });
  const reviews = {
    science: readyReview({ documentTitle: "Integrated Science", subjectId: "subject-science" }),
    maths: readyReview({ documentTitle: "Core Mathematics", subjectId: "subject-maths", subjectMapping: "conflict" }),
    partial: readyReview({ documentTitle: "Chemistry notes", subjectId: "subject-science" }),
  };
  const rows = [science, maths, partial];

  assert.deepEqual(
    filterTutorBulkReviewItems(rows, reviews, { search: "core", subjectId: "", status: "all" }).map((row) => row.localId),
    ["maths"],
  );
  assert.deepEqual(
    filterTutorBulkReviewItems(rows, reviews, { search: "Chemistry", subjectId: "", status: "all" }).map((row) => row.localId),
    ["partial"],
  );
  assert.deepEqual(
    filterTutorBulkReviewItems(rows, reviews, { search: "", subjectId: "subject-science", status: "all" }).map((row) => row.localId),
    ["science", "partial"],
  );
  assert.deepEqual(
    filterTutorBulkReviewItems(rows, reviews, { search: "", subjectId: "", status: "ready" }).map((row) => row.localId),
    ["science"],
  );
  assert.deepEqual(
    filterTutorBulkReviewItems(rows, reviews, { search: "", subjectId: "", status: "attention" }).map((row) => row.localId),
    ["maths", "partial"],
  );
  assert.deepEqual(
    filterTutorBulkReviewItems(rows, reviews, { search: "", subjectId: "", status: "incomplete" }).map((row) => row.localId),
    ["partial"],
  );
  const finished = item("finished", {
    status: "incomplete",
    filename: "finished-chemistry.pdf",
    pageCount: 40,
    extractedPageEnd: 40,
    pendingPageStart: 41,
    originalId: "orig-finished",
  });
  const withFinished = [...rows, finished];
  const finishedReviews = {
    ...reviews,
    finished: readyReview({ documentTitle: "Finished chemistry", subjectId: "subject-science" }),
  };
  assert.deepEqual(
    filterTutorBulkReviewItems(withFinished, finishedReviews, { search: "", subjectId: "", status: "incomplete" }).map((row) => row.localId),
    ["partial"],
  );
  assert.deepEqual(
    filterTutorBulkReviewItems(withFinished, finishedReviews, { search: "", subjectId: "", status: "ready" }).map((row) => row.localId),
    ["science", "finished"],
  );
  assert.equal(rows.length, 3);
});

test("review pagination is 15 rows and keeps the requested page in range", () => {
  assert.equal(TUTOR_BULK_REVIEW_PAGE_SIZE, 15);
  const rows = Array.from({ length: 16 }, (_, index) => item(`row-${index}`));
  const first = paginateTutorBulkItems(rows, 1);
  const second = paginateTutorBulkItems(rows, 2);
  const clamped = paginateTutorBulkItems(rows, 9);
  assert.equal(first.slice.length, 15);
  assert.equal(first.pageCount, 2);
  assert.deepEqual(second.slice.map((row) => row.localId), ["row-15"]);
  assert.equal(clamped.page, 2);
  assert.equal(paginateTutorBulkItems(rows, 0).page, 1);
});

test("clearable selection skips failed, incomplete and active uploads", () => {
  const approved = item("approved", { status: "staged", approved: true, originalId: "orig-1" });
  const duplicate = item("duplicate", { status: "duplicate", approved: true, originalId: "orig-2" });
  const failed = item("failed", { status: "failed", approved: true });
  const incomplete = item("incomplete", { status: "incomplete", approved: true, pendingPageStart: 41 });
  const uploading = item("uploading", { status: "uploading", approved: true });
  const selected = {
    approved: true as const,
    duplicate: true as const,
    failed: true as const,
    incomplete: true as const,
    uploading: true as const,
  };
  assert.deepEqual(
    tutorBulkClearableSelection([approved, duplicate, failed, incomplete, uploading], selected).map((row) => row.localId),
    ["approved", "duplicate"],
  );
});
