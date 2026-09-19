import assert from "node:assert/strict";
import { test } from "node:test";

import { authFailureUserMessage, classifyAuthFailure } from "./classify-error.ts";

test("classifies expired tokens separately from PKCE and rate limits", () => {
  assert.equal(classifyAuthFailure({ code: "otp_expired", message: "Email link is invalid or has expired" }), "expired");
  assert.equal(
    classifyAuthFailure({
      message: "invalid request: both auth code and code verifier should be non-empty",
    }),
    "pkce",
  );
  assert.equal(classifyAuthFailure({ code: "over_email_send_rate_limit", message: "email rate limit exceeded" }), "rate_limit");
  assert.equal(classifyAuthFailure({ message: "Redirect URL not allowed" }), "config");
  assert.equal(classifyAuthFailure({ code: "invalid_credentials", message: "Invalid login credentials" }), "credentials");
  assert.equal(classifyAuthFailure({ message: "Failed to fetch" }), "connection");
});

test("does not reuse the expired copy for PKCE or configuration errors", () => {
  const expired = authFailureUserMessage("expired");
  assert.notEqual(authFailureUserMessage("pkce"), expired);
  assert.notEqual(authFailureUserMessage("config"), expired);
  assert.notEqual(authFailureUserMessage("rate_limit"), expired);
  assert.notEqual(authFailureUserMessage("connection"), expired);
});
