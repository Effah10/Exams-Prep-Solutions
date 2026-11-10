import assert from "node:assert/strict";
import { test } from "node:test";

import type { TutorSourceListItem } from "./desk-parse.ts";
import {
  applyTutorBulkApproveToRow,
  chunkTutorBulkApproveTargets,
  parseTutorBulkApproveRequest,
  summarizeTutorBulkApprove,
  tutorBulkApproveEligible,
  tutorBulkApproveRetryTargets,
  tutorBulkApproveSelectionKey,
  tutorBulkApproveTarget,
  TUTOR_BULK_APPROVE_BATCH_SIZE,
} from "./bulk-approve.ts";

const SHA = "8d3c5d885b07b4f419805c288d683835951ed8ddd4bdb2f06ab26d9a63cd3229";
const SHA2 = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";

function item(overrides: Partial<TutorSourceListItem> = {}): TutorSourceListItem {
  return {
    sourceId: "34c106a0-394e-4a17-979f-742a45a139ee",
    documentTitle: "EPS English Language Teaching Manual",
    countryCode: "GH",
    curriculumCode: "wassce",
    subjectId: "11111111-1111-4111-8111-111111111111",
    levelCode: "shs",
    languageCode: "en",
    resourceKind: "teaching_explanation",
    status: "draft",
    draftVersionId: "7a0efddc-0c9a-4dfa-9ccc-b6c8911384a6",
    draftNumber: 1,
    draftSha: SHA,
    approvedVersionId: null,
    approvedNumber: null,
    originalId: "28a7ad4c-af42-4eb0-97d1-7203d4aaa179",
    originalFilename: "manual.pdf",
    originalSha256: null,
    originalByteSize: 91032,
    rangeStart: 1,
    rangeEnd: 35,
    curriculumFileId: null,
    details: "saved",
    rowKind: "source",
    ...overrides,
  };
}

test("only draft rows with version id and content hash are eligible", () => {
  assert.equal(tutorBulkApproveEligible(item()), true);
  assert.equal(tutorBulkApproveEligible(item({ status: "approved", draftVersionId: null, draftSha: null, approvedVersionId: "7a0efddc-0c9a-4dfa-9ccc-b6c8911384a6", approvedNumber: 1 })), false);
  assert.equal(tutorBulkApproveEligible(item({ draftSha: null })), false);
  assert.equal(tutorBulkApproveEligible(item({ rowKind: "unused", status: "staged" })), false);
  assert.equal(tutorBulkApproveEligible(item({ rowKind: "batch" })), false);
});

test("selection keys bind source, version and revision so stale hashes do not silently match", () => {
  const target = tutorBulkApproveTarget(item())!;
  assert.equal(
    tutorBulkApproveSelectionKey(target),
    `34c106a0-394e-4a17-979f-742a45a139ee:7a0efddc-0c9a-4dfa-9ccc-b6c8911384a6:${SHA}`,
  );
  assert.notEqual(
    tutorBulkApproveSelectionKey(target),
    tutorBulkApproveSelectionKey({ ...target, expectedRevision: SHA2 }),
  );
});

test("partially approved documents with a draft remain eligible for document approval", () => {
  assert.equal(
    tutorBulkApproveEligible(item({
      approvedVersionId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      approvedNumber: 1,
      mixedStatus: true,
      extractedCoverage: { start: 1, end: 78, pages: [], gaps: [], complete: true },
      approvedCoverage: { start: 41, end: 78, pages: [], gaps: [], complete: false },
    })),
    true,
  );
  assert.equal(
    tutorBulkApproveEligible(item({
      status: "approved",
      draftVersionId: null,
      draftSha: null,
      approvedVersionId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      approvedNumber: 1,
      mixedStatus: false,
      extractedCoverage: { start: 1, end: 35, pages: [], gaps: [], complete: true },
      approvedCoverage: { start: 1, end: 35, pages: [], gaps: [], complete: true },
    })),
    false,
  );
});

test("bulk request parsing rejects invalid payloads and deduplicates exact selections", () => {
  assert.equal(parseTutorBulkApproveRequest([]).ok, false);
  assert.equal(parseTutorBulkApproveRequest([{ versionId: "bad" }]).ok, false);
  const parsed = parseTutorBulkApproveRequest([
    {
      sourceId: "34c106a0-394e-4a17-979f-742a45a139ee",
      versionId: "7a0efddc-0c9a-4dfa-9ccc-b6c8911384a6",
      expectedRevision: SHA,
      documentTitle: "Manual",
      draftNumber: 1,
    },
    {
      sourceId: "34c106a0-394e-4a17-979f-742a45a139ee",
      versionId: "7a0efddc-0c9a-4dfa-9ccc-b6c8911384a6",
      expectedRevision: SHA,
      documentTitle: "Manual duplicate",
      draftNumber: 1,
    },
  ]);
  assert.equal(parsed.ok, true);
  if (parsed.ok) assert.equal(parsed.targets.length, 1);
});

test("batches stay bounded and partial failures keep only failed selections for retry", () => {
  const targets = Array.from({ length: 12 }, (_, index) => ({
    sourceId: "34c106a0-394e-4a17-979f-742a45a139ee",
    versionId: `7a0efddc-0c9a-4dfa-9ccc-${(0xb6c8911384a0 + index).toString(16).padStart(12, "0")}`,
    expectedRevision: SHA,
    documentTitle: `Draft ${index}`,
    draftNumber: index + 1,
  }));
  const batches = chunkTutorBulkApproveTargets(targets);
  assert.equal(batches.length, Math.ceil(12 / TUTOR_BULK_APPROVE_BATCH_SIZE));
  assert.ok(batches.every((batch) => batch.length <= TUTOR_BULK_APPROVE_BATCH_SIZE));

  const summary = summarizeTutorBulkApprove([
    {
      status: "ok",
      sourceId: targets[0].sourceId,
      versionId: targets[0].versionId,
      versionNumber: 1,
      contentSha256: SHA,
    },
    {
      status: "error",
      sourceId: targets[1].sourceId,
      versionId: targets[1].versionId,
      expectedRevision: targets[1].expectedRevision,
      documentTitle: targets[1].documentTitle,
      draftNumber: targets[1].draftNumber,
      code: "stale",
      preparedVersionId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      preparedRevision: SHA2,
    },
  ]);
  assert.equal(summary.approvedCount, 1);
  assert.equal(summary.failedCount, 0);
  assert.equal(summary.awaitingAcknowledgementCount, 1);
  assert.deepEqual(tutorBulkApproveRetryTargets(summary.awaitingAcknowledgement), [{
    sourceId: targets[1].sourceId,
    curriculumFileId: null,
    versionId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    expectedRevision: SHA2,
    documentTitle: targets[1].documentTitle,
    draftNumber: targets[1].draftNumber,
    awaitingReview: true,
    preparedScope: null,
  }]);
});

test("successful rows clear drafts without inventing full approved coverage", () => {
  const draft = item({
    mixedStatus: false,
    approvedCoverage: {
      start: 1,
      end: 78,
      pages: Array.from({ length: 78 }, (_, i) => i + 1),
      gaps: [],
      complete: true,
    },
    extractedCoverage: {
      start: 1,
      end: 78,
      pages: Array.from({ length: 78 }, (_, i) => i + 1),
      gaps: [],
      complete: true,
    },
  });
  const priorCoverage = draft.approvedCoverage;
  const updated = applyTutorBulkApproveToRow(draft, {
    status: "ok",
    sourceId: draft.sourceId!,
    versionId: draft.draftVersionId!,
    versionNumber: 1,
    contentSha256: SHA,
  });
  assert.equal(updated.status, "approved");
  assert.equal(updated.approvedVersionId, draft.draftVersionId);
  assert.equal(updated.draftVersionId, null);
  assert.equal(updated.draftSha, null);
  assert.equal(updated.approvedCoverage, priorCoverage);
  assert.equal(tutorBulkApproveEligible(updated), false);
});
