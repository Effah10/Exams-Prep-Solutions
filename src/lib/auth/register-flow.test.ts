import assert from "node:assert/strict";
import { test } from "node:test";

import { firstRegisterFieldError, registerStepForFieldErrors } from "./register-flow.ts";

test("server field errors return to the step that owns the field", () => {
  assert.equal(registerStepForFieldErrors({ email: ["email"] }), 1);
  assert.equal(registerStepForFieldErrors({ schoolName: ["schoolName"] }), 2);
  assert.equal(registerStepForFieldErrors({ confirmPassword: ["passwordMismatch"] }), 3);
});

test("form-level failures without field errors stay on the final step", () => {
  assert.equal(registerStepForFieldErrors(undefined), 3);
  assert.equal(registerStepForFieldErrors({}), 3);
});

test("the first invalid field is the first listed error in the current step", () => {
  assert.equal(
    firstRegisterFieldError({ phone: ["phoneRequired"], fullName: ["fullName"] }, 1),
    "fullName",
  );
  assert.equal(firstRegisterFieldError({ password: ["passwordMin"] }, 3), "password");
});
