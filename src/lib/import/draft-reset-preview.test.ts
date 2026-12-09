import assert from "node:assert/strict";
import { test } from "node:test";

import {
  DraftResetPreviewParseError,
  parseDraftResetExpected,
  parseDraftResetPreview,
} from "./draft-reset-preview.ts";

const fullExpected = {
  mode: "paper",
  batchIds: ["aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"],
  paperId: "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb",
  deletePaper: true,
  paperStatus: "draft",
  batchStatuses: { "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa": "abandoned" },
  questionIdsToDelete: ["cccccccc-cccc-cccc-cccc-cccccccccccc"],
  questionIdsToKeep: ["dddddddd-dddd-dddd-dddd-dddddddddddd"],
  membershipKeys: ["bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb:cccccccc-cccc-cccc-cccc-cccccccccccc"],
  itemIds: [],
  storagePaths: ["imports/example/may.docx"],
  counts: {
    uploads: 1,
    imports: 1,
    memberships: 1,
    questionsToDelete: 1,
    questionsToKeep: 1,
  },
};

test("parseDraftResetExpected preserves every fingerprint field", () => {
  const preserved = parseDraftResetExpected(fullExpected);
  assert.deepEqual(preserved, fullExpected);
  for (const key of [
    "paperStatus",
    "batchStatuses",
    "membershipKeys",
    "itemIds",
    "questionIdsToDelete",
    "questionIdsToKeep",
    "storagePaths",
  ] as const) {
    assert.ok(key in preserved, `missing ${key}`);
    assert.deepEqual(preserved[key], fullExpected[key]);
  }
});

test("parseDraftResetExpected rejects missing or malformed snapshots", () => {
  assert.throws(() => parseDraftResetExpected(null), DraftResetPreviewParseError);
  assert.throws(() => parseDraftResetExpected(undefined), DraftResetPreviewParseError);
  assert.throws(() => parseDraftResetExpected("draft"), DraftResetPreviewParseError);
  assert.throws(() => parseDraftResetExpected([]), DraftResetPreviewParseError);
});

test("parseDraftResetPreview does not rebuild a stripped expected object", () => {
  const preview = parseDraftResetPreview({
    mode: "paper",
    block: null,
    paper: {
      id: fullExpected.paperId,
      subjectId: null,
      subjectName: "Integrated Science",
      year: 2020,
      session: "may_june",
      paperType: "objective",
      status: "draft",
      title: "May",
    },
    imports: [],
    sharedImports: [],
    counts: fullExpected.counts,
    questionsToDelete: [
      {
        questionId: fullExpected.questionIdsToDelete[0],
        itemId: null,
        batchId: null,
        sourceNumber: "1",
      },
    ],
    questionsToKeep: [
      {
        questionId: fullExpected.questionIdsToKeep[0],
        itemId: null,
        batchId: null,
        sourceNumber: "2",
        reason: "linked_existing",
      },
    ],
    live: null,
    expected: fullExpected,
  });

  assert.deepEqual(preview.expected, fullExpected);
  assert.equal(preview.expected.paperStatus, "draft");
  assert.deepEqual(preview.expected.membershipKeys, fullExpected.membershipKeys);
  assert.deepEqual(preview.expected.storagePaths, fullExpected.storagePaths);
  assert.deepEqual(preview.expected.questionIdsToDelete, fullExpected.questionIdsToDelete);
});

test("parseDraftResetPreview rejects payloads without expected", () => {
  assert.throws(
    () =>
      parseDraftResetPreview({
        mode: "paper",
        block: null,
        counts: fullExpected.counts,
      }),
    DraftResetPreviewParseError,
  );
});
