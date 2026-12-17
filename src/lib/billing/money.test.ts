import assert from "node:assert/strict";
import { test } from "node:test";

import { discountPesewas, ghsToPesewas, quoteMoney } from "./money.ts";
import { paystackSignature, paystackSignatureMatches } from "./paystack-signature.ts";

const absorb = {
  policy: "absorb" as const,
  percent: 1.95,
  fixedPesewas: 0,
  capPesewas: null,
  percentageOnly: true,
  rateConfirmed: true,
  providerAddsFee: false,
};

const studentPays = { ...absorb, policy: "student" as const };

test("catalogue prices convert to integer pesewas", () => {
  assert.equal(ghsToPesewas(30), 3000);
  assert.equal(ghsToPesewas(100), 10000);
  assert.equal(ghsToPesewas(1150), 115000);
});

test("discount applies before the processing fee", () => {
  assert.equal(discountPesewas({ planPricePesewas: 10000, discountType: "percent", percentOff: 10 }), 1000);
  assert.equal(discountPesewas({ planPricePesewas: 3000, discountType: "fixed", amountOffPesewas: 500 }), 500);
  assert.equal(discountPesewas({ planPricePesewas: 3000, discountType: "fixed", amountOffPesewas: 9000 }), 3000);
});

test("merchant absorb leaves the student paying the discounted price", () => {
  const quote = quoteMoney(10000, 1000, absorb);
  assert.equal(quote.discountedPesewas, 9000);
  assert.equal(quote.feePesewas, 0);
  assert.equal(quote.totalPesewas, 9000);
});

test("student pays a confirmed percentage-only rate by grossing up after discount", () => {
  const quote = quoteMoney(10000, 0, studentPays);
  const expected = Math.ceil(10000 / (1 - 0.0195));
  assert.equal(quote.totalPesewas, expected);
  assert.equal(quote.feePesewas, expected - 10000);
  const discounted = quoteMoney(10000, 1000, studentPays);
  assert.equal(discounted.totalPesewas, Math.ceil(9000 / (1 - 0.0195)));
});

test("a full discount charges nothing and adds no fee", () => {
  const quote = quoteMoney(3000, 3000, studentPays);
  assert.equal(quote.totalPesewas, 0);
  assert.equal(quote.feePesewas, 0);
});

test("the app does not add a fee when Paystack already adds one", () => {
  const quote = quoteMoney(10000, 0, { ...studentPays, providerAddsFee: true });
  assert.equal(quote.feePesewas, 0);
  assert.equal(quote.totalPesewas, 10000);
});

test("webhook signatures cover the raw body", () => {
  const body = "{\"event\":\"charge.success\",\"data\":{\"reference\":\"EPS-1\"}}";
  const signature = paystackSignature(body, "sk_test_example");
  assert.equal(paystackSignatureMatches(body, signature, "sk_test_example"), true);
  assert.equal(paystackSignatureMatches(`${body} `, signature, "sk_test_example"), false);
  assert.equal(paystackSignatureMatches(body, signature, "other"), false);
});
