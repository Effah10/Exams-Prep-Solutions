import assert from "node:assert/strict";
import { test } from "node:test";

import { noticeFromAuthError, withAuthError } from "./links.ts";

test("expired and invalid email-link errors become a login notice, not a student redirect", () => {
  assert.equal(noticeFromAuthError("expired"), "link_used");
  assert.equal(withAuthError("/login", "expired"), "/login?notice=link_used");
  assert.equal(withAuthError("/login", "pkce"), "/login?error=pkce");
});
