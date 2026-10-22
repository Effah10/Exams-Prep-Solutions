import assert from "node:assert/strict";
import { test } from "node:test";

import { auditActionArea, auditActionLabel, humanizeAuditAction, isKnownAuditAction } from "./audit-labels.ts";

const translate = (key: string) => `t:${key}`;

test("known actions, including support actions, use translations", () => {
  assert.equal(auditActionLabel("create_support_reply", translate), "t:actions.create_support_reply");
  assert.equal(auditActionLabel("create_support_internal_note", translate), "t:actions.create_support_internal_note");
  assert.equal(auditActionLabel("update_support_ticket", translate), "t:actions.update_support_ticket");
  assert.equal(auditActionLabel("bootstrap_admin_membership", translate), "t:actions.bootstrap_admin_membership");
});

test("unknown actions get a readable fallback instead of a raw identifier", () => {
  assert.equal(isKnownAuditAction("reassign_support_ticket"), false);
  assert.equal(auditActionLabel("reassign_support_ticket", translate), "Reassign support ticket");
  assert.equal(humanizeAuditAction("  EXPORT--report_v2 "), "Export report v2");
  assert.equal(auditActionLabel("___", translate), "t:unknownAction");
  assert.equal(auditActionLabel("", translate), "t:unknownAction");
});

test("actions are grouped by area for their icon", () => {
  assert.equal(auditActionArea("create_support_reply"), "support");
  assert.equal(auditActionArea("update_admin_permissions"), "team");
  assert.equal(auditActionArea("publish_question"), "content");
  assert.equal(auditActionArea("approve_tutor_knowledge_version"), "content");
  assert.equal(auditActionArea("something", "support_tickets"), "support");
  assert.equal(auditActionArea("something"), "other");
});
