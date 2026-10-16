import assert from "node:assert/strict";
import { test } from "node:test";

import {
  firstRegisterFieldError,
  isSilentSignupOutcome,
  registerStepForFieldErrors,
  signupDisposition,
} from "./register-flow.ts";

test("server field errors return to the step that owns the field", () => {
  assert.equal(registerStepForFieldErrors({ email: ["email"] }), 1);
  assert.equal(registerStepForFieldErrors({ schoolName: ["schoolName"] }), 2);
  assert.equal(registerStepForFieldErrors({ confirmPassword: ["passwordMismatch"] }), 3);
});

test("form-level failures without field errors stay on the final step", () => {
  assert.equal(registerStepForFieldErrors(undefined), 3);
  assert.equal(registerStepForFieldErrors({}), 3);
});

test("an obfuscated signup user is not provisioned", () => {
  assert.equal(signupDisposition({ user: { id: "user-1", identities: [] }, sessionUserId: null }), "await_email");
  assert.equal(signupDisposition({ user: null, sessionUserId: null }), "await_email");
  assert.equal(
    signupDisposition({ user: { id: "user-1", identities: [{ id: "id-1" }] }, sessionUserId: null }),
    "await_email",
  );
  assert.equal(
    signupDisposition({ user: { id: "user-1", identities: [{ id: "id-1" }] }, sessionUserId: "other" }),
    "await_email",
  );
  assert.equal(
    signupDisposition({ user: { id: "user-1", identities: [{ id: "id-1" }] }, sessionUserId: "user-1" }),
    "provision",
  );
});

test("duplicate and missing-account signup errors stay silent", () => {
  assert.equal(isSilentSignupOutcome({ message: "User already registered" }), true);
  assert.equal(isSilentSignupOutcome({ code: "user_already_exists", message: "already been registered" }), true);
  assert.equal(isSilentSignupOutcome({ message: "User not found" }), true);
  assert.equal(isSilentSignupOutcome({ code: "email_address_invalid", message: "Email address is invalid" }), false);
});

test("the first invalid field is the first listed error in the current step", () => {
  assert.equal(
    firstRegisterFieldError({ phone: ["phoneRequired"], fullName: ["fullName"] }, 1),
    "fullName",
  );
  assert.equal(firstRegisterFieldError({ password: ["passwordMin"] }, 3), "password");
});
