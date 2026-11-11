import assert from "node:assert/strict";
import { test } from "node:test";

import type { TutorSourceListItem } from "./desk-parse.ts";
import {
  tutorApprovedPageCount,
  tutorAwaitingReviewPageCount,
  tutorDocumentApproveEligible,
  tutorDocumentDisplayStatus,
  tutorDocumentFullyApproved,
  tutorDocumentReviewSourceId,
  tutorDocumentSummary,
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
  assert.equal(tutorDocumentDisplayStatus(row), "mixed");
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
  assert.equal(tutorDocumentDisplayStatus(row), "approved");
});

test("zero approved pages never displays partially approved", () => {
  const physics = item({
    documentTitle: "LM Physics section 2 LVersion",
    status: "draft",
    approvedVersionId: null,
    approvedNumber: null,
    draftVersionId: "7a0efddc-0c9a-4dfa-9ccc-b6c8911384a6",
    draftSha: "8d3c5d885b07b4f419805c288d683835951ed8ddd4bdb2f06ab26d9a63cd3229",
    mixedStatus: true,
    extractedCoverage: { start: 1, end: 40, pages: Array.from({ length: 40 }, (_, i) => i + 1), gaps: [], complete: true },
    approvedCoverage: { start: null, end: null, pages: [], gaps: [], complete: false },
  });
  assert.equal(tutorApprovedPageCount(physics), 0);
  assert.equal(tutorAwaitingReviewPageCount(physics), 40);
  assert.equal(tutorDocumentDisplayStatus(physics), "draft");
  assert.notEqual(tutorDocumentDisplayStatus(physics), "mixed");
});

test("union approved page arrays count every distinct approved page", () => {
  const maths = item({
    documentTitle: "Mathematics Curriculum",
    status: "approved",
    draftVersionId: null,
    draftSha: null,
    mixedStatus: true,
    extractedCoverage: { start: 1, end: 385, pages: Array.from({ length: 385 }, (_, i) => i + 1), gaps: [], complete: true },
    approvedCoverage: {
      start: 301,
      end: 380,
      pages: [...Array.from({ length: 40 }, (_, i) => i + 301), ...Array.from({ length: 40 }, (_, i) => i + 341)],
      blankPages: [2],
      gaps: [],
      complete: false,
    },
    approvedPageCount: 80,
  });
  assert.equal(tutorApprovedPageCount(maths), 80);
  assert.equal(tutorDocumentSummary(maths).blankCount, 1);
  assert.equal(tutorDocumentSummary(maths).awaitingCount, 304);
  assert.equal(tutorDocumentDisplayStatus(maths), "mixed");
});

test("verified blank pages are separate from approved text and do not await review", () => {
  const pages = Array.from({ length: 10 }, (_, i) => i + 1);
  const row = item({
    status: "approved",
    draftVersionId: null,
    draftSha: null,
    mixedStatus: false,
    documentStatus: "approved",
    extractedCoverage: { start: 1, end: 10, pages, gaps: [], complete: true, blankPages: [2] },
    approvedCoverage: {
      start: 1,
      end: 10,
      pages: pages.filter((page) => page !== 2),
      blankPages: [2],
      gaps: [],
      complete: true,
    },
    approvedPageCount: 9,
  });
  assert.equal(tutorDocumentSummary(row).blankCount, 1);
  assert.equal(tutorAwaitingReviewPageCount(row), 0);
  assert.equal(tutorDocumentFullyApproved(row), true);
  assert.equal(tutorDocumentDisplayStatus(row), "approved");
});

test("full approval with a correction draft is approved_with_changes", () => {
  const row = item({
    status: "draft",
    draftVersionId: "7a0efddc-0c9a-4dfa-9ccc-b6c8911384a6",
    draftSha: "8d3c5d885b07b4f419805c288d683835951ed8ddd4bdb2f06ab26d9a63cd3229",
    mixedStatus: false,
    approvedCoverage: { start: 1, end: 78, pages: Array.from({ length: 78 }, (_, i) => i + 1), gaps: [], complete: true },
  });
  assert.equal(tutorDocumentFullyApproved(row), false);
  assert.equal(tutorDocumentDisplayStatus(row), "approved_with_changes");
});

test("approved material without page numbers stays approved", () => {
  const manual = item({
    status: "approved",
    draftVersionId: null,
    draftSha: null,
    mixedStatus: false,
    documentStatus: null,
    rangeStart: null,
    rangeEnd: null,
    extractedCoverage: { start: null, end: null, pages: [], gaps: [], complete: false },
    approvedCoverage: { start: null, end: null, pages: [], gaps: [], complete: false },
  });
  assert.equal(tutorDocumentDisplayStatus(manual), "approved");
  assert.equal(tutorDocumentFullyApproved(manual), true);
});

test("equal extracted and approved counts do not imply whole-document approval when PDF is incomplete", () => {
  const partial = item({
    status: "approved",
    draftVersionId: null,
    draftSha: null,
    mixedStatus: false,
    documentStatus: null,
    extractedCoverage: {
      start: 1,
      end: 40,
      pages: Array.from({ length: 40 }, (_, i) => i + 1),
      gaps: [],
      complete: false,
    },
    approvedCoverage: {
      start: 1,
      end: 40,
      pages: Array.from({ length: 40 }, (_, i) => i + 1),
      gaps: [],
      complete: false,
    },
  });
  assert.equal(tutorDocumentDisplayStatus(partial), "mixed");
  assert.equal(tutorDocumentFullyApproved(partial), false);
});

test("review href prefers a draft fragment over the approved lead", () => {
  const row = item({
    sourceId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    status: "approved",
    fragments: [
      {
        originalId: "11111111-1111-4111-8111-111111111111",
        sourceId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        rangeStart: 1,
        rangeEnd: 60,
        status: "approved",
        details: "saved",
      },
      {
        originalId: "22222222-2222-4222-8222-222222222222",
        sourceId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
        rangeStart: 61,
        rangeEnd: 220,
        status: "draft",
        details: "saved",
      },
    ],
  });
  assert.equal(tutorDocumentReviewSourceId(row), "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb");
});
