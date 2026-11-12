import assert from "node:assert/strict";
import test from "node:test";

import {
  createImportQueueItem,
  detectImportFileKind,
  importFileWithinLimit,
  takeImportQueueBatch,
} from "./import-queue.ts";

test("detects docx and pdf kinds and enforces per-type limits", () => {
  assert.equal(detectImportFileKind("paper.docx"), "docx");
  assert.equal(detectImportFileKind("answers.PDF", "application/pdf"), "pdf");
  assert.equal(detectImportFileKind("notes.txt"), "unsupported");
  assert.equal(importFileWithinLimit("docx", 10 * 1024 * 1024), true);
  assert.equal(importFileWithinLimit("docx", 10 * 1024 * 1024 + 1), false);
  assert.equal(importFileWithinLimit("pdf", 20 * 1024 * 1024), true);
  assert.equal(importFileWithinLimit("pdf", 20 * 1024 * 1024 + 1), false);
});

test("queue concurrency leaves later files waiting", () => {
  const items = [
    createImportQueueItem({ localId: "1", filename: "a.docx", byteSize: 10 }),
    createImportQueueItem({ localId: "2", filename: "b.docx", byteSize: 10 }),
    createImportQueueItem({ localId: "3", filename: "c.pdf", byteSize: 10, mimeType: "application/pdf" }),
  ];
  items[0].status = "uploading";
  const next = takeImportQueueBatch(items, 2);
  assert.deepEqual(
    next.map((item) => item.localId),
    ["2"],
  );
});
