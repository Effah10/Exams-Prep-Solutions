import assert from "node:assert/strict";
import test from "node:test";
import { renderPaymentConfirmationEmail } from "./payment-confirmation-email.ts";

test("payment confirmation includes a protected receipt URL, test banner and escaped details", () => {
  const email = renderPaymentConfirmationEmail({
    studentName: "<Student>", plan: "Weekly", amount: "GHS 30.00", reference: "EPS / callback",
    method: "Mobile Money", starts: "15 Dec 2026", expires: "22 Dec 2026",
    appOrigin: "http://127.0.0.1:3114", test: true,
  });
  assert.match(email.subject, /^\[TEST\]/);
  assert.match(email.html, /&lt;Student&gt;/);
  assert.doesNotMatch(email.html, /<Student>/);
  assert.match(email.text, /\/student\/payments\/receipt\/EPS%20%2F%20callback/);
  assert.match(email.html, /no real money moved/);
});
