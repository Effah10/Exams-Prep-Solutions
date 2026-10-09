import assert from "node:assert/strict";
import test from "node:test";

import { DEFAULT_MOBILE_NAV, parseMobileNav } from "./mobile-nav.ts";

test("mobile navigation defaults to home, exams, mock and profile", () => {
  assert.deepEqual(parseMobileNav(undefined), [...DEFAULT_MOBILE_NAV]);
  assert.deepEqual(parseMobileNav(null), [...DEFAULT_MOBILE_NAV]);
  assert.deepEqual(parseMobileNav(["home", "subjects"]), [...DEFAULT_MOBILE_NAV]);
  assert.deepEqual(parseMobileNav(["home", "home", "exams", "mock"]), [...DEFAULT_MOBILE_NAV]);
  assert.deepEqual(parseMobileNav(["home", "billing", "exams", "mock"]), [...DEFAULT_MOBILE_NAV]);
});

test("a valid four-destination preference is preserved in order", () => {
  assert.deepEqual(parseMobileNav(["subjects", "help", "exams", "profile"]), [
    "subjects",
    "help",
    "exams",
    "profile",
  ]);
});
