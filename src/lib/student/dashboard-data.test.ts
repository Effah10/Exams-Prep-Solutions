import assert from "node:assert/strict";
import test from "node:test";

import { studentFirstName, studentInitials } from "./profile-display.ts";
import { getAvailableStudentNav } from "./navigation.ts";
import { nextStudentTheme, parseStudentTheme } from "./theme.ts";
import { recentActivityDestination } from "./activity-links.ts";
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
  const tutor = items.find((item) => item.id === "aiSupport");
  const revision = items.findIndex((item) => item.id === "revisionPlan");
  assert.ok(tutor?.available && tutor.href === "/student/ai-tutor" && tutor.soon);
  assert.equal(items.findIndex((item) => item.id === "aiSupport"), revision + 1);
  const withTutor = getAvailableStudentNav(undefined, { tutorIncluded: true });
  assert.equal(withTutor.find((item) => item.id === "aiSupport")?.soon, false);
  assert.ok(items.some((item) => item.id === "exams" && item.href === "/student/exams"));
  assert.ok(items.some((item) => item.id === "mock" && item.href === "/student/mock"));
  assert.ok(items.some((item) => item.id === "revisionPlan" && item.href === "/student/revision-plan"));
  assert.ok(items.some((item) => item.id === "rankings" && item.href === "/student/rankings"));
  const progressIndex = items.findIndex((item) => item.id === "progress");
  const rankingsIndex = items.findIndex((item) => item.id === "rankings");
  assert.ok(progressIndex >= 0 && rankingsIndex === progressIndex + 1);
});

test("bottom nav covers home exams mock profile with nested matching", async () => {
  const { STUDENT_BOTTOM_NAV, isStudentNavActive, shouldHideStudentBottomNav } = await import(
    "./navigation.ts"
  );
  assert.equal(STUDENT_BOTTOM_NAV.length, 4);
  assert.deepEqual(
    STUDENT_BOTTOM_NAV.map((item) => item.id),
    ["home", "exams", "mock", "profile"],
  );
  const { pickStudentNavId, STUDENT_NAV_PLAN } = await import("./navigation.ts");
  assert.equal(isStudentNavActive("/student/revision-plan", "/student/dashboard"), false);
  assert.equal(isStudentNavActive("/student/revision-plan", "/student/revision-plan"), true);
  assert.equal(pickStudentNavId("/student/revision-plan", STUDENT_NAV_PLAN), "revisionPlan");
  assert.equal(pickStudentNavId("/student/rankings", STUDENT_NAV_PLAN), "rankings");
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

test("completed activity opens the results route for its delivery mode", () => {
  assert.deepEqual(recentActivityDestination("learn-1", "learn", "practice"), {
    mode: "practice",
    href: "/student/practice/learn-1/results",
  });
  assert.deepEqual(recentActivityDestination("paper-1", "past_paper", "practice"), {
    mode: "past_paper",
    href: "/student/past-papers/paper-1/results",
  });
  assert.deepEqual(recentActivityDestination("mock-1", "mock", "mock"), {
    mode: "mock",
    href: "/student/mock/mock-1/results",
  });
  assert.deepEqual(recentActivityDestination("legacy-1", null, "practice"), {
    mode: "practice",
    href: "/student/practice/legacy-1/results",
  });
});

test("average score uses an em-dash case when no percentages exist", () => {
  assert.equal(summarizePercentages([]), null);
  assert.equal(summarizePercentages([80, 90]), 85);
});
