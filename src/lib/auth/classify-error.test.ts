import assert from "node:assert/strict";
import { test } from "node:test";

import { authFailureUserMessage, classifyAuthFailure, passwordUpdateErrorCode } from "./classify-error.ts";
import { captureAuthRequest } from "./auth-request.ts";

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

test("classifies restricted Supabase email delivery separately from form and credential errors", () => {
  assert.equal(
    classifyAuthFailure({ code: "email_address_not_authorized", message: "Email address not authorized" }),
    "email_delivery",
  );
  assert.equal(classifyAuthFailure({ code: "email_provider_disabled" }), "email_delivery");
  assert.equal(classifyAuthFailure({ code: "signup_disabled" }), "config");
  assert.equal(classifyAuthFailure({ code: "email_address_invalid" }), "invalid");
  assert.match(authFailureUserMessage("email_delivery"), /email/i);
});

test("maps a reused password and a dead recovery session to safe messages", () => {
  const same = classifyAuthFailure({
    code: "same_password",
    message: "New password should be different from the old password.",
  });
  assert.equal(same, "same_password");
  assert.equal(passwordUpdateErrorCode(same), "samePassword");
  assert.equal(authFailureUserMessage(same), "This password cannot be used. Please choose another password.");

  const weak = classifyAuthFailure({ code: "weak_password", message: "Password should be at least 8 characters" });
  assert.equal(weak, "password_policy");
  assert.equal(
    classifyAuthFailure({ message: "Password cannot be longer than 72 characters" }),
    "password_policy",
  );
  assert.equal(passwordUpdateErrorCode(weak), "passwordWeak");

  const expired = classifyAuthFailure({ message: "Auth session missing" });
  assert.equal(expired, "expired");
  assert.equal(passwordUpdateErrorCode(expired), "resetInvalid");
  assert.equal(passwordUpdateErrorCode("rate_limit"), "rate_limit");
  assert.equal(passwordUpdateErrorCode("unknown"), "unknown");
});

test("a rejected Auth transport request becomes a recoverable connection result", async () => {
  const result = await captureAuthRequest(async () => {
    throw new TypeError("fetch failed");
  });

  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.error.code, "auth_request_failed");
    assert.equal(classifyAuthFailure(result.error), "connection");
    assert.match(result.error.message, /fetch failed/i);
  }
});
