import assert from "node:assert/strict";
import test from "node:test";

import { createHash } from "node:crypto";

import {
  classifyTutorBulkDuplicate,
  createTutorBulkImportItem,
  fileMatchesTutorBulkImportItem,
  hydrateTutorBulkImportItem,
  parseIncompleteExtractionNote,
  persistTutorBulkImport,
  readPersistedTutorBulkImport,
  runTutorBulkImportQueue,
  summarizeTutorBulkImport,
  tutorBulkImportContinueTarget,
  tutorBulkImportDismissKey,
  tutorBulkImportExtractionAttention,
  tutorBulkImportExtractionCoverage,
  tutorBulkImportIsClearable,
  tutorBulkImportNeedsFileReselect,
  tutorBulkImportPath,
  tutorBulkImportRetryEligible,
  tutorBulkImportStorageKey,
  tutorBulkPendingRange,
} from "./bulk-import.ts";
import { TUTOR_MAX_CURRICULUM_BYTES, TUTOR_MAX_ORIGINAL_BYTES } from "./limits.ts";

test("upload path stays bounded between original, curriculum and too_large", () => {
  assert.equal(tutorBulkImportPath(TUTOR_MAX_ORIGINAL_BYTES), "original");
  assert.equal(tutorBulkImportPath(TUTOR_MAX_ORIGINAL_BYTES + 1), "curriculum");
  assert.equal(tutorBulkImportPath(15_770_000), "curriculum");
  assert.equal(tutorBulkImportPath(TUTOR_MAX_CURRICULUM_BYTES), "curriculum");
  assert.equal(tutorBulkImportPath(TUTOR_MAX_CURRICULUM_BYTES + 1), "too_large");
});

test("identical hashes reuse staged results and changed bytes are new", () => {
  const sha = "a".repeat(64);
  assert.deepEqual(
    classifyTutorBulkDuplicate({
      contentSha256: sha,
      existingSha256: sha,
      existingOriginalId: "11111111-1111-4111-8111-111111111111",
      existingCurriculumFileId: null,
    }),
    { kind: "identical", originalId: "11111111-1111-4111-8111-111111111111", curriculumFileId: null },
  );
  assert.deepEqual(
    classifyTutorBulkDuplicate({
      contentSha256: sha,
      existingSha256: "b".repeat(64),
      existingOriginalId: "11111111-1111-4111-8111-111111111111",
      existingCurriculumFileId: null,
    }),
    { kind: "new" },
  );
});

test("pending ranges stay visible after a bounded first window", () => {
  assert.deepEqual(tutorBulkPendingRange(45, 40), { start: 41, end: 45 });
  assert.equal(tutorBulkPendingRange(28, 28), null);
  assert.deepEqual(tutorBulkPendingRange(100, 40), { start: 41, end: 80 });
});

test("queue workers isolate failures when the worker catches them", async () => {
  const seen: number[] = [];
  const failed: number[] = [];
  await runTutorBulkImportQueue([0, 1, 2, 3, 4], 2, async (item) => {
    try {
      if (item === 2) throw new Error("boom");
      seen.push(item);
    } catch {
      failed.push(item);
    }
  });
  assert.deepEqual(seen.sort(), [0, 1, 3, 4]);
  assert.deepEqual(failed, [2]);
});

test("queue storage keys stay scoped to admin and environment", () => {
  assert.equal(
    tutorBulkImportStorageKey({ adminUserId: "Admin-1", environmentHost: "Project.supabase.co" }),
    "tutor-bulk-import-v5:project.supabase.co:admin-1",
  );
  assert.notEqual(
    tutorBulkImportStorageKey({ adminUserId: "a", environmentHost: "host-a" }),
    tutorBulkImportStorageKey({ adminUserId: "a", environmentHost: "host-b" }),
  );
});

test("incomplete extraction notes keep pending page ranges explicit", () => {
  assert.deepEqual(parseIncompleteExtractionNote(["page_count:28", "incomplete:21-28"]), { start: 21, end: 28 });
  assert.equal(parseIncompleteExtractionNote(["layout"]), null);
});

test("hash and persistence keep staged ids across refresh payloads", () => {
  const bytes = new Uint8Array([1, 2, 3, 4]);
  const sha = createHash("sha256").update(bytes).digest("hex");
  assert.equal(sha.length, 64);
  const item = createTutorBulkImportItem({ localId: "local-1", filename: "notes.pdf", byteSize: bytes.byteLength });
  item.contentSha256 = sha;
  item.status = "staged";
  item.originalId = "11111111-1111-4111-8111-111111111111";
  item.progress = 100;
  const persisted = persistTutorBulkImport([item]);
  assert.equal(persisted.items.length, 1);
  assert.equal(persisted.items[0].originalId, item.originalId);
  assert.equal(persisted.items[0].contentSha256, sha);
  assert.deepEqual(summarizeTutorBulkImport([item]).staged, 1);
});

test("failed rows without server ids survive persistence and hydration", () => {
  const failed = createTutorBulkImportItem({ localId: "math-1", filename: "math.pdf", byteSize: 246_000 });
  failed.status = "failed";
  failed.errorCode = "unsupported";
  failed.contentSha256 = "a".repeat(64);
  failed.progress = 0;
  const uploading = createTutorBulkImportItem({ localId: "social-1", filename: "social.pdf", byteSize: 15_770_000 });
  uploading.status = "uploading";
  uploading.contentSha256 = "b".repeat(64);
  uploading.progress = 25;
  uploading.curriculumFileId = "22222222-2222-4222-8222-222222222222";
  const persisted = persistTutorBulkImport([failed, uploading]);
  assert.equal(persisted.items.length, 2);
  assert.equal(persisted.items.find((row) => row.localId === "math-1")?.status, "failed");
  assert.equal(persisted.items.find((row) => row.localId === "math-1")?.errorCode, "unsupported");
  assert.equal(persisted.items.find((row) => row.localId === "social-1")?.status, "failed");
  assert.equal(persisted.items.find((row) => row.localId === "social-1")?.curriculumFileId, uploading.curriculumFileId);
  const restoredFailed = hydrateTutorBulkImportItem(persisted.items.find((row) => row.localId === "math-1")!);
  const restoredSocial = hydrateTutorBulkImportItem(persisted.items.find((row) => row.localId === "social-1")!);
  assert.equal(restoredFailed.status, "failed");
  assert.equal(restoredFailed.errorCode, "unsupported");
  assert.equal(restoredSocial.status, "failed");
  assert.equal(restoredSocial.curriculumFileId, uploading.curriculumFileId);
  assert.equal(tutorBulkImportNeedsFileReselect(restoredFailed, false), true);
  assert.equal(tutorBulkImportRetryEligible(restoredFailed, false), false);
  assert.equal(tutorBulkImportRetryEligible(restoredFailed, true), true);
  assert.equal(fileMatchesTutorBulkImportItem({ name: "math.pdf", size: 246_000 } as File, restoredFailed), true);
  assert.equal(fileMatchesTutorBulkImportItem({ name: "other.pdf", size: 246_000 } as File, restoredFailed), false);
  assert.deepEqual(summarizeTutorBulkImport([restoredFailed, restoredSocial]), {
    total: 2,
    queued: 0,
    active: 0,
    staged: 0,
    duplicate: 0,
    incomplete: 0,
    failed: 2,
    cancelled: 0,
  });
});

test("dismissed keys stay cleared after refresh without deleting server ids", () => {
  const item = createTutorBulkImportItem({ localId: "done-1", filename: "done.pdf", byteSize: 1000 });
  item.status = "staged";
  item.contentSha256 = "c".repeat(64);
  item.originalId = "33333333-3333-4333-8333-333333333333";
  item.approved = true;
  const key = tutorBulkImportDismissKey(item);
  const persisted = persistTutorBulkImport([item], [key]);
  assert.equal(tutorBulkImportIsClearable(item), true);
  const raw = JSON.stringify(persisted);
  const restored = readPersistedTutorBulkImport(raw);
  assert.equal(restored?.items.length, 0);
  assert.deepEqual(restored?.dismissedKeys, [key]);
});

test("dismiss and clear-completed only drop browser queue rows; originals stay referenced by key", () => {
  const keep = createTutorBulkImportItem({ localId: "keep-1", filename: "keep.pdf", byteSize: 1000 });
  keep.status = "staged";
  keep.contentSha256 = "a".repeat(64);
  keep.originalId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  keep.approved = true;

  const drop = createTutorBulkImportItem({ localId: "drop-1", filename: "drop.pdf", byteSize: 1000 });
  drop.status = "staged";
  drop.contentSha256 = "b".repeat(64);
  drop.originalId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  drop.sourceId = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
  drop.approved = true;

  const selected = createTutorBulkImportItem({ localId: "sel-1", filename: "sel.pdf", byteSize: 1000 });
  selected.status = "duplicate";
  selected.contentSha256 = "d".repeat(64);
  selected.originalId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
  selected.approved = true;

  assert.equal(tutorBulkImportIsClearable(drop), true);
  assert.equal(tutorBulkImportIsClearable(selected), true);

  // Individual dismiss / clear selected finished: only those keys are remembered.
  const afterDismiss = persistTutorBulkImport(
    [keep, drop, selected],
    [tutorBulkImportDismissKey(drop), tutorBulkImportDismissKey(selected)],
  );
  const restoredDismiss = readPersistedTutorBulkImport(JSON.stringify(afterDismiss));
  assert.deepEqual(restoredDismiss?.items.map((row) => row.localId), ["keep-1"]);
  assert.equal(restoredDismiss?.items[0]?.originalId, keep.originalId);
  assert.ok(restoredDismiss?.dismissedKeys.includes(tutorBulkImportDismissKey(drop)));
  assert.ok(restoredDismiss?.dismissedKeys.includes(tutorBulkImportDismissKey(selected)));

  // Clear completed: all clearable finished rows dismissed; server ids only live in keys.
  const afterClearAll = persistTutorBulkImport(
    [keep, drop, selected],
    [keep, drop, selected].map((row) => tutorBulkImportDismissKey(row)),
  );
  const restoredClear = readPersistedTutorBulkImport(JSON.stringify(afterClearAll));
  assert.deepEqual(restoredClear?.items, []);
  assert.equal(restoredClear?.dismissedKeys.length, 3);
});

test("extraction coverage separates upload completion from pending pages", () => {
  const item = createTutorBulkImportItem({ localId: "book-1", filename: "chem.pdf", byteSize: 8_000_000 });
  item.status = "incomplete";
  item.originalId = "44444444-4444-4444-8444-444444444444";
  item.pageCount = 283;
  item.extractedPageStart = 1;
  item.extractedPageEnd = 40;
  item.pendingPageStart = 41;
  item.pendingPageEnd = 80;
  item.progress = 100;
  const coverage = tutorBulkImportExtractionCoverage(item);
  assert.equal(coverage.phase, "partial");
  assert.equal(coverage.uploaded, true);
  assert.equal(coverage.extractedPages, 40);
  assert.equal(coverage.remainingPages, 243);
  assert.equal(coverage.nextStart, 41);
  assert.equal(coverage.nextEnd, 80);
  assert.equal(tutorBulkImportExtractionAttention(item), "partial");
  assert.equal(tutorBulkImportContinueTarget(item), "original");
});

test("complete page coverage overrides a stale incomplete status", () => {
  const item = createTutorBulkImportItem({ localId: "book-2", filename: "done.pdf", byteSize: 1000 });
  item.status = "incomplete";
  item.originalId = "55555555-5555-4555-8555-555555555555";
  item.pageCount = 40;
  item.extractedPageStart = 1;
  item.extractedPageEnd = 40;
  item.pendingPageStart = 41;
  item.progress = 100;
  const coverage = tutorBulkImportExtractionCoverage(item);
  assert.equal(coverage.phase, "complete");
  assert.equal(coverage.remainingPages, 0);
  assert.equal(tutorBulkImportExtractionAttention(item), null);
  assert.equal(tutorBulkImportContinueTarget(item), null);
  const summary = summarizeTutorBulkImport([item]);
  assert.equal(summary.incomplete, 0);
  assert.equal(summary.staged, 1);
});

test("an incomplete claim without page counts stays unverified", () => {
  const item = createTutorBulkImportItem({ localId: "book-3", filename: "unknown.pdf", byteSize: 1000 });
  item.status = "incomplete";
  item.originalId = "66666666-6666-4666-8666-666666666666";
  item.pendingPageStart = 41;
  const coverage = tutorBulkImportExtractionCoverage(item);
  assert.equal(coverage.phase, "unverified");
  assert.equal(coverage.remainingPages, null);
  assert.notEqual(coverage.phase, "complete");
  assert.equal(tutorBulkImportContinueTarget(item), null);
  assert.equal(tutorBulkImportExtractionAttention(item), "unverified");
});

test("continue target requires a stored file and remaining pages", () => {
  const item = createTutorBulkImportItem({ localId: "book-4", filename: "chem.pdf", byteSize: 1000 });
  item.status = "staged";
  item.pageCount = 80;
  item.extractedPageEnd = 40;
  assert.equal(tutorBulkImportContinueTarget(item), null);
  item.originalId = "77777777-7777-4777-8777-777777777777";
  assert.equal(tutorBulkImportContinueTarget(item), "original");
  item.curriculumFileId = "88888888-8888-4888-8888-888888888888";
  assert.equal(tutorBulkImportContinueTarget(item), "curriculum");
  item.extractedPageEnd = 80;
  assert.equal(tutorBulkImportContinueTarget(item), null);
});

test("hydrate clears stale approved when server coverage is only partial", () => {
  const row = {
    ...persistTutorBulkImport(
      [{
        ...createTutorBulkImportItem({ localId: "hist-1", filename: "history.pdf", byteSize: 1000 }),
        status: "staged" as const,
        progress: 100,
        originalId: "57739268-d4eb-45de-98d1-078b4adb2484",
        approved: true,
      }],
      [],
      {},
    ).items[0],
  };
  const mixed = hydrateTutorBulkImportItem(row, {
    server: {
      originalId: "57739268-d4eb-45de-98d1-078b4adb2484",
      documentStatus: "mixed",
      hasApproved: true,
      hasDraft: false,
      pendingUnlinked: false,
      pageCount: 100,
    },
  });
  assert.equal(mixed.approved, false);
  const complete = hydrateTutorBulkImportItem(row, {
    server: {
      originalId: "57739268-d4eb-45de-98d1-078b4adb2484",
      documentStatus: "approved",
      hasApproved: true,
      hasDraft: false,
      pendingUnlinked: false,
      pageCount: 35,
    },
  });
  assert.equal(complete.approved, true);
});
