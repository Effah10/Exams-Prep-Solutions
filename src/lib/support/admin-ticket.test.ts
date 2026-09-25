import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  parseAdminReplyTicketFormData,
  parseAdminUpdateTicketFormData,
} from "./admin-ticket-schema.ts";

describe("admin ticket schema", () => {
  it("accepts a valid status and priority update", () => {
    const form = new FormData();
    form.set("ticketId", "11111111-1111-4111-8111-111111111111");
    form.set("status", "in_progress");
    form.set("priority", "high");
    form.set("expectedUpdatedAt", "2026-09-25T10:00:00.000Z");

    const parsed = parseAdminUpdateTicketFormData(form);
    assert.equal(parsed.ok, true);
    if (parsed.ok) {
      assert.equal(parsed.data.status, "in_progress");
      assert.equal(parsed.data.priority, "high");
    }
  });

  it("rejects unknown status values", () => {
    const form = new FormData();
    form.set("ticketId", "11111111-1111-4111-8111-111111111111");
    form.set("status", "escalated");
    form.set("priority", "medium");
    form.set("expectedUpdatedAt", "2026-09-25T10:00:00.000Z");

    const parsed = parseAdminUpdateTicketFormData(form);
    assert.equal(parsed.ok, false);
    if (!parsed.ok) {
      assert.equal(parsed.fieldErrors.status, "ticketStatusInvalid");
    }
  });

  it("defaults reply mode to public and preserves drafts", () => {
    const form = new FormData();
    form.set("ticketId", "11111111-1111-4111-8111-111111111111");
    form.set("message", "We are looking into this.");
    form.set("submissionId", "22222222-2222-4222-8222-222222222222");
    form.set("expectedUpdatedAt", "2026-09-25T10:00:00.000Z");

    const parsed = parseAdminReplyTicketFormData(form);
    assert.equal(parsed.ok, true);
    if (parsed.ok) {
      assert.equal(parsed.data.mode, "public");
      assert.equal(parsed.data.reopenIfClosed, false);
      assert.equal(parsed.values.message, "We are looking into this.");
    }
  });

  it("accepts internal notes and reopen flag", () => {
    const form = new FormData();
    form.set("ticketId", "11111111-1111-4111-8111-111111111111");
    form.set("message", "Staff follow-up needed tomorrow.");
    form.set("mode", "internal");
    form.set("submissionId", "33333333-3333-4333-8333-333333333333");
    form.set("expectedUpdatedAt", "2026-09-25T10:00:00.000Z");
    form.set("reopenIfClosed", "true");

    const parsed = parseAdminReplyTicketFormData(form);
    assert.equal(parsed.ok, true);
    if (parsed.ok) {
      assert.equal(parsed.data.mode, "internal");
      assert.equal(parsed.data.reopenIfClosed, true);
    }
  });
});
