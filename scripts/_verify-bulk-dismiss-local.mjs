/**
 * Local-only fixture: dismiss / clear-selected / clear-completed apply to browser
 * queue persistence only. Cancel leaves state untouched. No hosted mutate.
 */
import assert from "node:assert/strict";
import {
  createTutorBulkImportItem,
  persistTutorBulkImport,
  readPersistedTutorBulkImport,
  tutorBulkImportDismissKey,
  tutorBulkImportIsClearable,
} from "../src/lib/tutor/knowledge/bulk-import.ts";
import { tutorBulkClearableSelection } from "../src/lib/tutor/knowledge/bulk-import-workspace.ts";

function finished(localId, shaPrefix, patch = {}) {
  const item = createTutorBulkImportItem({ localId, filename: `${localId}.pdf`, byteSize: 1200 });
  item.status = "staged";
  item.contentSha256 = `${shaPrefix}${"0".repeat(62)}`;
  item.originalId = `11111111-1111-4111-8111-${localId.padStart(12, "0").slice(-12)}`;
  item.approved = true;
  Object.assign(item, patch);
  return item;
}

function applyDismiss(items, dismissedKeys, candidates) {
  const clearable = candidates.filter((item) => tutorBulkImportIsClearable(item));
  const keys = clearable.map((item) => tutorBulkImportDismissKey(item));
  const ids = new Set(clearable.map((item) => item.localId));
  return {
    items: items.filter((item) => !ids.has(item.localId)),
    dismissedKeys: [...new Set([...dismissedKeys, ...keys])],
    clearable,
  };
}

const a = finished("a", "aa", { sourceId: "22222222-2222-4222-8222-222222222221" });
const b = finished("b", "bb", { sourceId: "22222222-2222-4222-8222-222222222222" });
const c = finished("c", "cc");
let items = [a, b, c];
let dismissedKeys = [];

// Cancel / Escape: no mutation.
const beforeCancel = JSON.stringify(persistTutorBulkImport(items, dismissedKeys));
const cancelled = applyDismiss(items, dismissedKeys, [a]); // dialog opened then cancelled → discard result
assert.equal(cancelled.clearable.length, 1);
assert.equal(JSON.stringify(persistTutorBulkImport(items, dismissedKeys)), beforeCancel);

// Individual dismiss.
({ items, dismissedKeys } = applyDismiss(items, dismissedKeys, [a]));
assert.deepEqual(items.map((row) => row.localId), ["b", "c"]);
assert.ok(dismissedKeys.includes(tutorBulkImportDismissKey(a)));
assert.equal(a.originalId && a.sourceId ? "kept-refs" : "missing", "kept-refs");

// Clear selected finished (b only).
const selected = tutorBulkClearableSelection(items, { b: true });
assert.deepEqual(selected.map((row) => row.localId), ["b"]);
({ items, dismissedKeys } = applyDismiss(items, dismissedKeys, selected));
assert.deepEqual(items.map((row) => row.localId), ["c"]);

// Clear completed (remaining clearable).
({ items, dismissedKeys } = applyDismiss(items, dismissedKeys, items.filter((row) => tutorBulkImportIsClearable(row))));
assert.deepEqual(items, []);
assert.equal(dismissedKeys.length, 3);

// Reopen page: persistence keeps dismissals; no server ids deleted from payload keys only.
const raw = JSON.stringify(persistTutorBulkImport([a, b, c], dismissedKeys));
const restored = readPersistedTutorBulkImport(raw);
assert.deepEqual(restored?.items, []);
assert.equal(restored?.dismissedKeys.length, 3);
assert.ok(restored.dismissedKeys.every((key) => key.startsWith("sha:") || key.startsWith("original:")));

console.log("PASS bulk dismiss local fixture (cancel, dismiss, clear selected, clear completed, reopen)");
