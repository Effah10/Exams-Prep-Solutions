import assert from "node:assert/strict";
import { test } from "node:test";

import type { TutorSourceListItem } from "./desk-parse.ts";
import {
  tutorApprovedPageCount,
  tutorAwaitingReviewPageCount,
  tutorDocumentApproveEligible,
  tutorDocumentFullyApproved,
  tutorExtractedPageCount,
} from "./document-approve.ts";

function item(overrides: Partial<TutorSourceListItem> = {}): TutorSourceListItem {
  return {
    sourceId: "34c106a0-394e-4a17-979f-742a45a139ee",
    documentTitle: "LM additional mathematics section 1 TV",
    countryCode: "GH",
    curriculumCode: "wassce",
    subjectId: "11111111-1111-4111-8111-111111111111",
    levelCode: "shs",
    languageCode: "en",
    resourceKind: "teaching_explanation",
    status: "draft",
    draftVersionId: "7a0efddc-0c9a-4dfa-9ccc-b6c8911384a6",
    draftNumber: 2,
    draftSha: "8d3c5d885b07b4f419805c288d683835951ed8ddd4bdb2f06ab26d9a63cd3229",
    approvedVersionId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    approvedNumber: 1,
    originalId: "28a7ad4c-af42-4eb0-97d1-7203d4aaa179",
    originalFilename: "LM-additional-mathematics-section-1-TV.pdf",
    originalSha256: null,
    originalByteSize: 91032,
    rangeStart: 1,
    rangeEnd: 78,
    curriculumFileId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    details: "saved",
    rowKind: "source",
    mixedStatus: true,
    extractedCoverage: { start: 1, end: 78, pages: Array.from({ length: 78 }, (_, i) => i + 1), gaps: [], complete: true },
    approvedCoverage: { start: 41, end: 78, pages: Array.from({ length: 38 }, (_, i) => i + 41), gaps: [], complete: false },
    ...overrides,
  };
}

test("page counts separate extracted, approved and awaiting review", () => {
  const row = item();
  assert.equal(tutorExtractedPageCount(row), 78);
  assert.equal(tutorApprovedPageCount(row), 38);
  assert.equal(tutorAwaitingReviewPageCount(row), 40);
  assert.equal(tutorDocumentFullyApproved(row), false);
  assert.equal(tutorDocumentApproveEligible(row), true);
});

test("fully approved documents are not approval candidates", () => {
  const row = item({
    status: "approved",
    draftVersionId: null,
    draftSha: null,
    approvedNumber: 2,
    mixedStatus: false,
    approvedCoverage: { start: 1, end: 78, pages: Array.from({ length: 78 }, (_, i) => i + 1), gaps: [], complete: true },
  });
  assert.equal(tutorDocumentFullyApproved(row), true);
  assert.equal(tutorDocumentApproveEligible(row), false);
  assert.equal(tutorAwaitingReviewPageCount(row), 0);
});
