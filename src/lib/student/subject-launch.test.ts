import assert from "node:assert/strict";
import test from "node:test";

import {
  STUDENT_LAUNCHED_SUBJECT_SLUGS,
  canStartSubjectLearning,
  filterLaunchedSubjects,
  isSubjectLaunched,
  partitionSubjectsForLaunch,
  subjectLaunchAccess,
  subjectSlugsWithAccessiblePapers,
} from "./subject-launch.ts";

test("four core subjects are launched in fixed order", () => {
  assert.deepEqual([...STUDENT_LAUNCHED_SUBJECT_SLUGS], [
    "english-language",
    "mathematics",
    "integrated-science",
    "social-studies",
  ]);
  assert.equal(isSubjectLaunched("economics"), false);
  assert.equal(isSubjectLaunched("social-studies"), true);
});

test("launch access stays separate from admin active and auto-enables with first paper", () => {
  assert.equal(subjectLaunchAccess("economics", true), "coming_soon");
  assert.equal(subjectLaunchAccess("english-language", false), "papers_coming_soon");
  assert.equal(subjectLaunchAccess("social-studies", true), "ready");
  assert.equal(canStartSubjectLearning("english-language", false), false);
  assert.equal(canStartSubjectLearning("social-studies", true), true);
});

test("partition keeps launch order and parks electives under coming soon", () => {
  const subjects = [
    { slug: "economics" },
    { slug: "social-studies" },
    { slug: "english-language" },
    { slug: "biology" },
  ];
  const { launched, comingSoon } = partitionSubjectsForLaunch(subjects);
  assert.deepEqual(
    launched.map((s) => s.slug),
    ["english-language", "social-studies"],
  );
  assert.deepEqual(
    comingSoon.map((s) => s.slug),
    ["economics", "biology"],
  );
});

test("practice selectors only include launched subjects in launch order", () => {
  const filtered = filterLaunchedSubjects([
    { slug: "economics" },
    { slug: "social-studies" },
    { slug: "mathematics" },
    { slug: "english-language" },
  ]);
  assert.deepEqual(
    filtered.map((s) => s.slug),
    ["english-language", "mathematics", "social-studies"],
  );
});

test("accessible paper slugs come from the student paper catalogue", () => {
  const slugs = subjectSlugsWithAccessiblePapers([
    { subjectSlug: "social-studies" },
    { subjectSlug: "social-studies" },
    { subjectSlug: null },
  ]);
  assert.equal(slugs.has("social-studies"), true);
  assert.equal(slugs.has("english-language"), false);
});
