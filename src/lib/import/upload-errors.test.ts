import assert from "node:assert/strict";
import test from "node:test";

import { classifyImportUploadFailure } from "./upload-errors.ts";
import { importJourney } from "./batch-rules.ts";

test("upload failures keep storage, size, structure and missing theory storage apart", () => {
  assert.equal(classifyImportUploadFailure(new Error("file_too_large")), "file_too_large");
  assert.equal(classifyImportUploadFailure(new Error("The object exceeded the maximum allowed size")), "file_too_large");
  assert.equal(
    classifyImportUploadFailure(new Error("Could not find the function public.admin_stage_theory_import(uuid, jsonb, jsonb) in the schema cache")),
    "theoryStorageUnavailable",
  );
  assert.equal(classifyImportUploadFailure(new Error("THEORY_INVALID_TREE")), "theoryStructureInvalid");
  assert.equal(classifyImportUploadFailure(new Error("THEORY_TREE_TOO_DEEP")), "theoryStructureInvalid");
  assert.equal(classifyImportUploadFailure(new Error("theory_label:α")), "theoryStructureInvalid");
  assert.equal(classifyImportUploadFailure(new Error("import_items_create_failed")), "uploadFailed");
  assert.equal(classifyImportUploadFailure(new Error("theory_empty_prompt")), "theoryStructureInvalid");
  assert.equal(classifyImportUploadFailure(new Error("new row violates row-level security policy")), "storageFailed");
  assert.equal(classifyImportUploadFailure(new Error("unexpected staging boom")), "uploadFailed");
});

test("import journey tells the admin which step is blocking", () => {
  assert.deepEqual(importJourney({ paperLinked: false, total: 4, needs: 4, ready: 0, saved: 0, theoryOnly: false }), { step: 1, block: "paper" });
  assert.deepEqual(importJourney({ paperLinked: true, total: 4, needs: 2, ready: 1, saved: 1, theoryOnly: false }), { step: 3, block: "review" });
  assert.deepEqual(importJourney({ paperLinked: true, total: 2, needs: 0, ready: 2, saved: 0, theoryOnly: true }), { step: 4, block: "save" });
  assert.deepEqual(importJourney({ paperLinked: true, total: 2, needs: 0, ready: 0, saved: 2, theoryOnly: true }), { step: 5, block: "theoryPublish" });
  assert.deepEqual(importJourney({ paperLinked: true, total: 2, needs: 0, ready: 0, saved: 2, theoryOnly: false }), { step: 5, block: "publish" });
});
