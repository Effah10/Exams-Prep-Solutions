import assert from "node:assert/strict";
import { test } from "node:test";

import { topicNeedsPageReference, topicNeedsTransactionReference } from "./topics.ts";
import { contactSchema, parseContactFormData } from "./schema.ts";

function form(entries: Record<string, string>) {
  const data = new FormData();
  for (const [key, value] of Object.entries(entries)) {
    data.set(key, value);
  }
  return data;
}

const valid = {
  fullName: "Ama Mensah",
  email: "ama.test@example.com",
  topic: "general",
  message: "I would like help choosing subjects for the trial.",
  locale: "en",
  submissionId: "11111111-1111-4111-8111-111111111111",
};

test("accepts a complete public enquiry", () => {
  const parsed = contactSchema.safeParse(valid);
  assert.equal(parsed.success, true);
});

test("rejects an invalid email and a missing topic", () => {
  const parsed = contactSchema.safeParse({ ...valid, email: "not-an-email", topic: "billing" });
  assert.equal(parsed.success, false);
});

test("rejects a message that is too short or too long", () => {
  assert.equal(contactSchema.safeParse({ ...valid, message: "Too short" }).success, false);
  assert.equal(contactSchema.safeParse({ ...valid, message: "x".repeat(2001) }).success, false);
});

test("rejects an unknown topic code", () => {
  assert.equal(contactSchema.safeParse({ ...valid, topic: "other" }).success, false);
});

test("treats a filled honeypot as a bot submission", () => {
  const parsed = parseContactFormData(form({ ...valid, companyWebsite: "https://spam.example" }));
  assert.equal(parsed.honeypot, true);
});

test("plans topic may include a transaction reference", () => {
  assert.equal(topicNeedsTransactionReference("plans"), true);
  assert.equal(topicNeedsPageReference("plans"), false);
  const parsed = contactSchema.safeParse({
    ...valid,
    topic: "plans",
    transactionReference: "pay_123",
  });
  assert.equal(parsed.success, true);
});

test("technical and correction topics may include a page reference", () => {
  assert.equal(topicNeedsPageReference("technical"), true);
  assert.equal(topicNeedsPageReference("correction"), true);
  const parsed = contactSchema.safeParse({
    ...valid,
    topic: "correction",
    pageOrQuestionRef: "English Language / Q12",
  });
  assert.equal(parsed.success, true);
});
