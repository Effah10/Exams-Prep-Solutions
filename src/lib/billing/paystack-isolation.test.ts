import assert from "node:assert/strict";
import test from "node:test";
import { isPaystackTestAccountAllowed, paystackTestTarget } from "./paystack-isolation.ts";

test("hosted checkout requires an explicitly approved separate test database and account", () => {
  const app = "https://payments-test.examsprepsolutions.com";
  const db = "https://staging.supabase.co";
  assert.equal(paystackTestTarget(app, db), "blocked");
  assert.equal(paystackTestTarget("https://examsprepsolutions.com", db, db), "blocked");
  const production = "https://poykjcgbbjgbvzacyemm.supabase.co";
  assert.equal(paystackTestTarget(app, production, production), "blocked");
  assert.equal(paystackTestTarget("http://127.0.0.1:3114", production, production), "blocked");
  const staging = paystackTestTarget(app, db, db);
  assert.equal(staging, "staging");
  assert.equal(isPaystackTestAccountAllowed(staging, "TEST@example.com", "test@example.com"), true);
  assert.equal(isPaystackTestAccountAllowed(staging, "other@example.com", "test@example.com"), false);
  assert.equal(paystackTestTarget("http://127.0.0.1:3114", "http://127.0.0.1:55630"), "local");
});

test("production TEST requires the canonical hosts, explicit opt-in and a tester allowlist", () => {
  const app = "https://examsprepsolutions.com";
  const db = "https://poykjcgbbjgbvzacyemm.supabase.co";
  assert.equal(paystackTestTarget(app, db), "blocked");
  assert.equal(paystackTestTarget("https://www.examsprepsolutions.com", db, undefined, true), "blocked");
  assert.equal(paystackTestTarget(app, "https://other.supabase.co", undefined, true), "blocked");
  const target = paystackTestTarget(app, db, undefined, true);
  assert.equal(target, "production-test");
  assert.equal(isPaystackTestAccountAllowed(target, "student@example.com"), false);
  assert.equal(isPaystackTestAccountAllowed(target, "student@example.com", "tester@example.com"), false);
  assert.equal(isPaystackTestAccountAllowed(target, "TESTER@example.com", " tester@example.com "), true);
});
