/**
 * Regression: one extract failure must not erase sibling queue rows, and
 * refresh must keep failed metadata until explicit remove.
 */
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const {
  createTutorBulkImportItem,
  hydrateTutorBulkImportItem,
  persistTutorBulkImport,
  readPersistedTutorBulkImport,
  summarizeTutorBulkImport,
  tutorBulkImportNeedsFileReselect,
  tutorBulkImportRetryEligible,
  runTutorBulkImportQueue,
} = await import(pathToFileURL(path.join(root, "src/lib/tutor/knowledge/bulk-import.ts")).href);

const math = createTutorBulkImportItem({ localId: "math", filename: "math.pdf", byteSize: 246000 });
const social = createTutorBulkImportItem({ localId: "social", filename: "social.pdf", byteSize: 15770000 });
const items = [math, social];
const files = new Map([["math", { name: "math.pdf" }], ["social", { name: "social.pdf" }]]);

await runTutorBulkImportQueue(items, 2, async (item) => {
  if (item.localId === "math") {
    item.status = "failed";
    item.errorCode = "unsupported";
    item.contentSha256 = "a".repeat(64);
    item.progress = 0;
    return;
  }
  item.status = "uploading";
  item.contentSha256 = "b".repeat(64);
  item.progress = 25;
  item.curriculumFileId = "11111111-1111-4111-8111-111111111111";
});

assert.equal(items.length, 2);
assert.equal(items[0].status, "failed");
assert.equal(items[1].status, "uploading");

const persisted = persistTutorBulkImport(items);
const raw = JSON.stringify(persisted);
const restoredPayload = readPersistedTutorBulkImport(raw);
assert.equal(restoredPayload?.items.length, 2);

const restored = restoredPayload.items.map((row) => hydrateTutorBulkImportItem(row));
assert.equal(restored.find((row) => row.localId === "math")?.errorCode, "unsupported");
assert.equal(restored.find((row) => row.localId === "social")?.status, "failed");
assert.equal(restored.find((row) => row.localId === "social")?.curriculumFileId, "11111111-1111-4111-8111-111111111111");

const summary = summarizeTutorBulkImport(restored);
assert.equal(summary.failed, 2);
assert.equal(summary.total, 2);

for (const row of restored) {
  assert.equal(tutorBulkImportNeedsFileReselect(row, false), true);
  assert.equal(tutorBulkImportRetryEligible(row, false), false);
  assert.equal(tutorBulkImportRetryEligible(row, files.has(row.localId)), true);
}

console.log(JSON.stringify({ ok: true, summary, persistedCount: persisted.items.length }, null, 2));
