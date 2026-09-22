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
  assert.ok(!items.some((item) => item.id === "practice"));
  assert.ok(!items.some((item) => item.id === "mockExams"));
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
