import assert from "node:assert/strict";
import test from "node:test";

import { importSaveError, isImportConflictError } from "./rpc-errors.ts";

test("IMPORT_CONFLICT raised as non-retryable P0001 maps to a conflict", () => {
  assert.equal(isImportConflictError({ code: "P0001", message: "IMPORT_CONFLICT" }), true);
});

test("legacy 40001 maps to a conflict and a lock timeout stays retryable", () => {
  assert.equal(isImportConflictError({ code: "40001", message: "IMPORT_CONFLICT" }), true);
  assert.equal(isImportConflictError({ code: "55P03", message: "canceling statement due to lock timeout" }), false);
  assert.equal(importSaveError({ code: "55P03", message: "canceling statement due to lock timeout" }), "busy");
});

test("save failures name the recoverable cause", () => {
  assert.equal(importSaveError({ message: "IMPORT_ANSWER_NOT_CONFIRMED" }), "answer");
  assert.equal(importSaveError({ message: "IMPORT_OPTIONS_AMBIGUOUS" }), "invalid");
  assert.equal(importSaveError({ message: "IMPORT_INVALID_PAYLOAD" }), "invalid");
  assert.equal(importSaveError({ message: "IMPORT_WARNINGS_UNACKNOWLEDGED" }), "warnings");
  assert.equal(importSaveError({ message: "IMPORT_DUPLICATE_DECISION_REQUIRED" }), "duplicate");
  assert.equal(importSaveError({ message: "IMPORT_LINK_CONTENT_MISMATCH" }), "duplicate");
  assert.equal(importSaveError({ message: "IMPORT_LINK_TARGET_REQUIRED" }), "duplicate");
  assert.equal(importSaveError({ message: "IMPORT_ITEM_LOCKED" }), "locked");
  assert.equal(importSaveError({ code: "P0001", message: "IMPORT_CONFLICT" }), "conflict");
  assert.equal(importSaveError({ code: "23505", message: "IMPORT_PAPER_LINK_CONFLICT" }), "paperLink");
  assert.equal(importSaveError({ message: "IMPORT_MIXED_CAPACITY" }), "mixedCapacity");
  assert.equal(importSaveError({ message: "THEORY_ITEM_NOT_APPROVED" }), "notApproved");
  assert.equal(importSaveError({ message: "THEORY_SCOPE_UNRESOLVED" }), "scope");
  assert.equal(importSaveError({ message: "THEORY_SCOPE_STILL_PRESENT" }), "scope");
  assert.equal(importSaveError({ message: "THEORY_SCOPE_UNCHANGED" }), "scope");
  assert.equal(importSaveError({ message: "THEORY_RESET_SAVED" }), "locked");
  assert.equal(importSaveError({ message: "PAPER_IDENTITY_DUPLICATE" }), "duplicatePaper");
  assert.equal(importSaveError({ message: "THEORY_RUBRIC_MARKS_REQUIRED" }), "marks");
  assert.equal(importSaveError({ message: "something else" }), "saveFailed");
});

test("other RPC failures are not conflicts", () => {
  assert.equal(isImportConflictError({ code: "42501", message: "ADMIN_PERMISSION_DENIED" }), false);
  assert.equal(isImportConflictError({ code: "55000", message: "IMPORT_ITEM_LOCKED" }), false);
  assert.equal(isImportConflictError({ code: "P0001", message: "IMPORT_PAPER_LINK_CONFLICT" }), false);
  assert.equal(isImportConflictError(null), false);
});
