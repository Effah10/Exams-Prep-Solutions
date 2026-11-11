import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  tutorPrepareClearsManualReview,
  tutorRepairRetainedApprovedSiblingsOnly,
  tutorWorkspaceConfirmRevisionMatches,
} from "./prepare-review.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const migration091 = path.join(root, "supabase/migrations/20261111180000_091_tutor_metadata_confirm_and_sibling_retain.sql");
const shaA = "a".repeat(64);
const shaB = "b".repeat(64);

test("prepare clears manual review only when repair explicitly marks retained siblings as sole reason", () => {
  assert.equal(
    tutorPrepareClearsManualReview({
      needsManualReview: true,
      retainedApprovedSiblingsOnly: true,
      approvedSiblings: [{ sourceId: "1" }],
      conflicts: [],
      blockedOriginalIds: [],
    }),
    true,
  );
  assert.equal(
    tutorRepairRetainedApprovedSiblingsOnly({
      needsManualReview: true,
      retainedApprovedSiblingsOnly: true,
    }),
    true,
  );
});

test("siblings plus another review reason stay blocked even when conflicts and blocked ids are empty", () => {
  // Repair authored false because another known reason coexisted with retained siblings.
  const repair = {
    needsManualReview: true,
    retainedApprovedSiblingsOnly: false,
    approvedSiblings: [{ sourceId: "sibling-approved" }],
    conflicts: [],
    blockedOriginalIds: [],
  };
  assert.equal(tutorPrepareClearsManualReview(repair), false);
  assert.equal(tutorRepairRetainedApprovedSiblingsOnly(repair), false);
});

test("prepare preserves unknown or other review blockers despite empty conflicts/blocked", () => {
  assert.equal(
    tutorPrepareClearsManualReview({
      needsManualReview: true,
      conflicts: [],
      blockedOriginalIds: [],
    }),
    false,
  );
  assert.equal(
    tutorPrepareClearsManualReview({
      needsManualReview: true,
      approvedSiblings: [{ sourceId: "1" }],
      conflicts: [],
      blockedOriginalIds: [],
      // Missing flag must not be inferred from siblings + empty arrays.
    }),
    false,
  );
  assert.equal(
    tutorPrepareClearsManualReview({
      needsManualReview: true,
      retainedApprovedSiblingsOnly: false,
      approvedSiblings: [{ sourceId: "1" }],
      conflicts: [],
      blockedOriginalIds: [],
    }),
    false,
  );
});

test("metadata confirm requires the displayed workspace hash", () => {
  assert.equal(tutorWorkspaceConfirmRevisionMatches(shaA, shaA), true);
  assert.equal(tutorWorkspaceConfirmRevisionMatches(shaA, shaB), false);
  assert.equal(tutorWorkspaceConfirmRevisionMatches(null, shaA), false);
  assert.equal(tutorWorkspaceConfirmRevisionMatches(shaA, null), false);
  assert.equal(tutorWorkspaceConfirmRevisionMatches("not-a-hash", shaA), false);
});

test("migration 091 sets retainedApprovedSiblingsOnly inside repair from known reasons", () => {
  const sql = fs.readFileSync(migration091, "utf8");
  assert.match(sql, /v_reason_siblings boolean := false/);
  assert.match(sql, /v_reason_other boolean := false/);
  assert.match(sql, /v_reason_siblings := true/);
  assert.match(sql, /v_reason_other := true/);
  assert.match(sql, /'retainedApprovedSiblingsOnly', v_reason_siblings and not v_reason_other/);
  assert.doesNotMatch(sql, /tutor_annotate_repair_retained_siblings/);
  assert.match(sql, /p_expected_revision text/);
  assert.match(sql, /TUTOR_STALE/);
  assert.match(sql, /v_workspace\.content_sha256 is distinct from v_expected/);
  assert.match(sql, /coalesce\(\(v_repair ->> 'retainedApprovedSiblingsOnly'\)::boolean, false\)/);
  assert.match(sql, /workspaceContentSha256/);
  assert.equal(sql.includes("and jsonb_array_length(v_conflicts) = 0\n       and jsonb_array_length(coalesce(v_repair -> 'blockedOriginalIds'"), false);
});
