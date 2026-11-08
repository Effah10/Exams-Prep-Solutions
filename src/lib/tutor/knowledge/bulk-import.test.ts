import assert from "node:assert/strict";
import test from "node:test";

import { createHash } from "node:crypto";

import {
  classifyTutorBulkDuplicate,
  createTutorBulkImportItem,
  parseIncompleteExtractionNote,
  persistTutorBulkImport,
  runTutorBulkImportQueue,
  summarizeTutorBulkImport,
  tutorBulkImportPath,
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
    "tutor-bulk-import-v2:project.supabase.co:admin-1",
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
