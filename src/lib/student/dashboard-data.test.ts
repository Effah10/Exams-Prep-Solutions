import assert from "node:assert/strict";
import test from "node:test";

import { studentFirstName, studentInitials } from "./profile-display.ts";
import { getAvailableStudentNav } from "./navigation.ts";
import { nextStudentTheme, parseStudentTheme } from "./theme.ts";
import { summarizePercentages } from "./learning-math.ts";

test("student display helpers prefer real names and initials", () => {
  assert.equal(studentFirstName("Ama Mensah"), "Ama");
  assert.equal(studentInitials("Ama Mensah"), "AM");
  assert.equal(studentFirstName(""), "Student");
  assert.equal(studentInitials(""), "ST");
});

test("only available student nav items are exposed", () => {
  const items = getAvailableStudentNav();
  assert.ok(items.every((item) => item.available));
  assert.ok(items.some((item) => item.id === "dashboard"));
  assert.ok(items.some((item) => item.id === "subjects" && item.href === "/student/subjects"));
  assert.ok(items.some((item) => item.id === "help"));
  assert.ok(items.some((item) => item.id === "settings"));
  assert.ok(items.some((item) => item.id === "subscription" && item.href === "/student/plans"));
  assert.ok(!items.some((item) => item.id === "practice"));
  assert.ok(!items.some((item) => item.id === "mockExams"));
});

test("bottom nav covers home subjects help profile with nested matching", async () => {
  const { STUDENT_BOTTOM_NAV, isStudentNavActive, shouldHideStudentBottomNav } = await import(
    "./navigation.ts"
  );
  assert.equal(STUDENT_BOTTOM_NAV.length, 4);
  assert.deepEqual(
    STUDENT_BOTTOM_NAV.map((item) => item.id),
    ["home", "subjects", "help", "profile"],
  );
  assert.equal(isStudentNavActive("/student/dashboard", "/student/dashboard"), true);
  assert.equal(isStudentNavActive("/student/subjects/math", "/student/subjects"), true);
  assert.equal(isStudentNavActive("/student/help/tickets/abc", "/student/help"), true);
  assert.equal(isStudentNavActive("/student/settings", "/student/settings"), true);
  assert.equal(shouldHideStudentBottomNav("/student/practice/attempt-1"), true);
  assert.equal(shouldHideStudentBottomNav("/student/dashboard"), false);
});

test("theme defaults to light and ignores legacy system preference", () => {
  assert.equal(parseStudentTheme(undefined), "light");
  assert.equal(parseStudentTheme("system"), "light");
  assert.equal(parseStudentTheme("dark"), "dark");
  assert.equal(parseStudentTheme("light"), "light");
  assert.equal(nextStudentTheme("light"), "dark");
  assert.equal(nextStudentTheme("dark"), "light");
});

test("average score uses an em-dash case when no percentages exist", () => {
  assert.equal(summarizePercentages([]), null);
  assert.equal(summarizePercentages([80, 90]), 85);
});
