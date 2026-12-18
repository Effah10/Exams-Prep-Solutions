import assert from "node:assert/strict";
import test from "node:test";
import { classifyPaystackEvent } from "./paystack-events.ts";

test("processed refunds use the original transaction reference and provider amount", () => {
  const event = classifyPaystackEvent({
    event: "refund.processed",
    data: {
      status: "processed", transaction_reference: "EPS-TEST", refund_reference: "refund-1",
      amount: "3000", currency: "GHS", domain: "test",
    },
  });
  assert.deepEqual(event, {
    type: "refund.processed", reference: "EPS-TEST", eventId: "refund.processed:refund-1:EPS-TEST",
    action: "refund", amount: 3000, currency: "GHS", environment: "test",
  });
});

test("unfinished refunds and unrelated transfer reversals cannot revoke purchase access", () => {
  for (const type of ["refund.pending", "refund.processing", "refund.failed", "refund.needs-attention", "transfer.reversed"]) {
    assert.equal(classifyPaystackEvent({
      event: type, data: { reference: "EPS-TEST", transaction_reference: "EPS-TEST" },
    }).action, "ignore");
  }
  assert.equal(classifyPaystackEvent({
    event: "refund.processed", data: { status: "processed", transaction_reference: "EPS-TEST", amount: "invalid" },
  }).action, "ignore");
  assert.equal(classifyPaystackEvent({
    event: "charge.success", data: { reference: "EPS-TEST" },
  }).action, "verify");
});
