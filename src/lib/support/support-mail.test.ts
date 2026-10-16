import assert from "node:assert/strict";
import { test } from "node:test";

import {
  buildContactNotification,
  buildTicketNotification,
  contactSourceUrl,
  deliverSupportEmail,
  supportFromAddress,
  supportRecipient,
} from "./support-mail.ts";

const notice = {
  reference: "EPS-AB12CD34",
  fullName: "Ama Mensah",
  email: "ama.test@example.com",
  topic: "plans",
  message: "Please check payment <script>alert(1)</script>\nThanks",
  transactionReference: "TX-100",
  submittedAt: "2026-10-16T22:00:00.000Z",
  sourceUrl: "https://examsprepsolutions.com/contact",
  locale: "en",
};

test("contact mail goes to the fixed support mailbox and replies to the visitor", () => {
  const email = buildContactNotification(notice);

  assert.equal(email.to, "support@examsprepsolutions.com");
  assert.equal(email.replyTo, "ama.test@example.com");
  assert.equal(email.from, "Exam Prep Solutions <notifications@auth.examsprepsolutions.com>");
  assert.equal(email.subject, "Exam Prep Solutions contact: Plans or payments");
  assert.match(email.text, /Full name: Ama Mensah/);
  assert.match(email.text, /Source: https:\/\/examsprepsolutions.com\/contact/);
  assert.equal(email.html.includes("<script>"), false);
  assert.match(email.html, /&lt;script&gt;/);
});

test("a visitor cannot change the recipient or add another address", () => {
  const email = buildContactNotification({
    ...notice,
    email: "visitor@example.com\nBcc: other@example.com",
    supportEmail: "other@example.com, attacker@example.com",
  });

  assert.equal(email.to, "support@examsprepsolutions.com");
  assert.equal(email.replyTo, undefined);
  assert.equal(email.subject.includes("\n"), false);
});

test("the from address stays on the verified auth domain", () => {
  assert.equal(supportFromAddress("Student <student@gmail.com>"), "Exam Prep Solutions <notifications@auth.examsprepsolutions.com>");
  assert.equal(
    supportFromAddress("Exam Prep Solutions <hello@auth.examsprepsolutions.com>"),
    "Exam Prep Solutions <hello@auth.examsprepsolutions.com>",
  );
  assert.equal(supportRecipient("not-an-email"), "support@examsprepsolutions.com");
});

test("ticket mail points at the stored ticket and does not replace it", () => {
  const email = buildTicketNotification({
    reference: "TCK-100",
    ticketId: "ticket-1",
    category: "technical",
    subjectLine: "Cannot open a paper",
    message: "The page stopped loading.",
    studentName: "Ama Mensah",
    studentEmail: "ama.test@example.com",
    openedAt: "2026-10-16T22:00:00.000Z",
    adminUrl: "https://examsprepsolutions.com/admin/support/tickets/ticket-1",
  });

  assert.equal(email.subject, "Exam Prep Solutions support ticket: TCK-100");
  assert.match(email.text, /The ticket in the app remains the record/);
  assert.match(email.text, /admin\/support\/tickets\/ticket-1/);
});

test("the public contact source uses the application origin", () => {
  assert.equal(contactSourceUrl("https://examsprepsolutions.com/"), "https://examsprepsolutions.com/contact");
});

test("a missing or failed provider does not return provider details", async () => {
  assert.equal(await deliverSupportEmail(buildContactNotification(notice), { apiKey: "" }), "unconfigured");

  const failed = await deliverSupportEmail(buildContactNotification(notice), {
    apiKey: "re_test_key",
    fetchImpl: async () => new Response(JSON.stringify({ message: "invalid api key re_test_key" }), { status: 401 }),
  });

  assert.equal(failed, "failed");

  const thrown = await deliverSupportEmail(buildContactNotification(notice), {
    apiKey: "re_test_key",
    fetchImpl: async () => {
      throw new Error("network down, key re_test_key");
    },
  });

  assert.equal(thrown, "failed");
});
