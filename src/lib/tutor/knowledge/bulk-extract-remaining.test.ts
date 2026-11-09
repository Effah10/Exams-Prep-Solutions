import assert from "node:assert/strict";
import test from "node:test";

import { createTutorBulkImportItem } from "./bulk-import.ts";
import {
  tutorBulkCanExtractRemaining,
  tutorBulkCoverageAfterRange,
  tutorBulkExtractUnsupportedReason,
  tutorBulkNextExtractRange,
} from "./bulk-extract-remaining.ts";
import { TUTOR_MAX_CURRICULUM_PAGES } from "./limits.ts";

test("next extract range stays within the 40-page bound and resumes after saved coverage", () => {
  const item = {
    ...createTutorBulkImportItem({ localId: "a", filename: "book.pdf", byteSize: 2_000_000 }),
    pageCount: 220,
    extractedPageEnd: 40,
    pendingPageStart: 41,
    pendingPageEnd: 80,
    curriculumFileId: "11111111-1111-4111-8111-111111111111",
  };
  assert.deepEqual(tutorBulkNextExtractRange(item), { start: 41, end: 80 });
  const after = tutorBulkCoverageAfterRange(item, { start: 41, end: 80 }, "22222222-2222-4222-8222-222222222222");
  assert.equal(after.extractedPageEnd, 80);
  assert.equal(after.pendingPageStart, 81);
  assert.equal(after.pendingPageEnd, 120);
  assert.equal(after.status, "incomplete");
  assert.equal(tutorBulkCanExtractRemaining({ ...item, ...after }), true);
});

test("resume after interruption does not invent a duplicate first window", () => {
  const item = {
    ...createTutorBulkImportItem({ localId: "b", filename: "long.pdf", byteSize: 3_000_000 }),
    pageCount: 283,
    extractedPageEnd: 120,
    pendingPageStart: 121,
    pendingPageEnd: 160,
    curriculumFileId: "11111111-1111-4111-8111-111111111111",
  };
  const next = tutorBulkNextExtractRange(item);
  assert.deepEqual(next, { start: 121, end: 160 });
  assert.notEqual(next?.start, 1);
});

test("documents over the curriculum page cap are unsupported rather than silently truncated", () => {
  const item = {
    ...createTutorBulkImportItem({ localId: "c", filename: "huge.pdf", byteSize: 8_000_000 }),
    pageCount: TUTOR_MAX_CURRICULUM_PAGES + 1,
    extractedPageEnd: 40,
    pendingPageStart: 41,
    pendingPageEnd: 80,
    curriculumFileId: "11111111-1111-4111-8111-111111111111",
  };
  assert.equal(tutorBulkExtractUnsupportedReason(item), "too_many_pages");
  assert.equal(tutorBulkCanExtractRemaining(item), false);
});
