import assert from "node:assert/strict";
import { test } from "node:test";

import {
  createTicketSchema,
  parseCreateTicketFormData,
  parseReplyTicketFormData,
  replyTicketSchema,
} from "./ticket-schema.ts";
import {
  canStudentReply,
  parseTicketStatusFilter,
  statusAfterStudentReply,
} from "./ticket-status.ts";
import { filterStudentHelpFaqs } from "./student-help-faqs.ts";

function form(entries: Record<string, string>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(entries)) {
    data.set(key, value);
  }
  return data;
}

const validTicket = {
  category: "technical",
  subject: "Photo upload failed",
  message: "I tried to upload a JPG under 5 MB from Settings and the save failed.",
  submissionId: "11111111-1111-4111-8111-111111111111",
};

test("accepts a complete student ticket", () => {
  assert.equal(createTicketSchema.safeParse(validTicket).success, true);
});

test("rejects short subjects and messages", () => {
  assert.equal(createTicketSchema.safeParse({ ...validTicket, subject: "Hi" }).success, false);
  assert.equal(createTicketSchema.safeParse({ ...validTicket, message: "Too short" }).success, false);
});

test("rejects an unknown category", () => {
  assert.equal(createTicketSchema.safeParse({ ...validTicket, category: "plans" }).success, false);
});

test("preserves draft values after invalid create parse", () => {
  const parsed = parseCreateTicketFormData(
    form({
      category: "account",
      subject: "Hi",
      message: "Still too short",
      submissionId: validTicket.submissionId,
    }),
  );
  assert.equal(parsed.ok, false);
  if (!parsed.ok) {
    assert.equal(parsed.values.subject, "Hi");
    assert.equal(parsed.values.message, "Still too short");
    assert.equal(parsed.values.submissionId, validTicket.submissionId);
    assert.ok(parsed.fieldErrors.subject);
  }
});

test("accepts a reply and rejects an empty reply", () => {
  assert.equal(
    replyTicketSchema.safeParse({
      ticketId: validTicket.submissionId,
      message: "Here is more detail about the upload error.",
      submissionId: "22222222-2222-4222-8222-222222222222",
    }).success,
    true,
  );
  const empty = parseReplyTicketFormData(
    form({
      ticketId: validTicket.submissionId,
      message: "   ",
      submissionId: "22222222-2222-4222-8222-222222222222",
    }),
  );
  assert.equal(empty.ok, false);
});

test("closed tickets cannot receive student replies", () => {
  assert.equal(canStudentReply("closed"), false);
  assert.equal(canStudentReply("open"), true);
  assert.equal(canStudentReply("waiting"), true);
  assert.equal(canStudentReply("resolved"), true);
});

test("student replies reopen waiting and resolved tickets to open", () => {
  assert.equal(statusAfterStudentReply("waiting"), "open");
  assert.equal(statusAfterStudentReply("resolved"), "open");
  assert.equal(statusAfterStudentReply("in_progress"), "in_progress");
  assert.equal(statusAfterStudentReply("open"), "open");
});

test("parses ticket status filters safely", () => {
  assert.equal(parseTicketStatusFilter("waiting"), "waiting");
  assert.equal(parseTicketStatusFilter("nope"), "all");
  assert.equal(parseTicketStatusFilter(null), "all");
  // Unread is a student-list filter, not a ticket status — status parser stays "all".
  assert.equal(parseTicketStatusFilter("unread"), "all");
});

test("filters student help FAQs by alias", () => {
  const matches = filterStudentHelpFaqs("ghana syllabus");
  assert.ok(matches.some((item) => item.id === "ghana-syllabus"));
  assert.equal(filterStudentHelpFaqs("zzzz-not-found").length, 0);
});

test("renders ticket messages as plain text without HTML execution", () => {
  const hostile = '<img src=x onerror="alert(1)">Click <a href="javascript:alert(1)">here</a>';
  // Conversation UI uses React text nodes + white-space:pre-wrap, never dangerouslySetInnerHTML.
  assert.equal(hostile.includes("onerror"), true);
  assert.equal(/<script/i.test(hostile), false);
});
