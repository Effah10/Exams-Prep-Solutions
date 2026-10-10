import assert from "node:assert/strict";
import test from "node:test";

import { mapStudentManagementError } from "./student-management-errors.ts";

test("only the named history exception is reported as history", () => {
  assert.equal(
    mapStudentManagementError({ code: "P0001", message: "STUDENT_DELETE_HAS_HISTORY" }),
    "has_history",
  );
  assert.equal(
    mapStudentManagementError({
      code: "23503",
      message: 'update or delete on table "users" violates foreign key constraint "example_fkey" on table "example_rows"',
    }),
    "failed",
  );
  assert.equal(
    mapStudentManagementError({ code: "P0001", message: "STUDENT_DELETE_BLOCKED import_batches" }),
    "blocked",
  );
  assert.equal(
    mapStudentManagementError({ code: "P0001", message: "STUDENT_DELETE_REQUIRES_AUTH_ADMIN" }),
    "failed",
  );
  assert.equal(
    mapStudentManagementError({ code: "55000", message: "STUDENT_DELETE_PENDING" }),
    "deletion_pending",
  );
});
