import assert from "node:assert/strict";
import test from "node:test";

import { filterStudentCatalogue } from "./subjects-filter.ts";
import { contentAvailability, studentSubjectDetailHref, studentSubjectsHref } from "./subjects-links.ts";

const sample = [
  {
    id: "1",
    slug: "english-language",
    name: "English Language",
    isCore: true,
    copyKey: "englishLanguage" as const,
    icon: "language" as const,
    hasLearningSubject: true,
    label: "English Language",
    focus: "Reading",
  },
  {
    id: "2",
    slug: "biology",
    name: "Biology",
    isCore: false,
    copyKey: "biology" as const,
    icon: "science" as const,
    hasLearningSubject: false,
    label: "Biology",
    focus: "Living systems",
  },
];

test("catalogue search and core filter combine", () => {
  const result = filterStudentCatalogue(sample, "biolgy", "elective");
  assert.equal(result.subjects.length, 1);
  assert.equal(result.subjects[0]?.slug, "biology");
});

test("content availability distinguishes catalogue-only, empty and failed counts", () => {
  assert.equal(contentAvailability(false, null, "ok"), "catalogue_only");
  assert.equal(
    contentAvailability(true, { topicCount: 0, objectiveCount: 0, theoryCount: 0 }, "ok"),
    "no_content",
  );
  assert.equal(contentAvailability(true, null, "error"), "counts_unavailable");
  assert.equal(
    contentAvailability(true, { topicCount: 2, objectiveCount: 5, theoryCount: 1 }, "ok"),
    "has_content",
  );
});

test("subject links preserve catalogue query state", () => {
  assert.equal(studentSubjectsHref({ q: "math", group: "core" }), "/student/subjects?q=math&group=core");
  assert.equal(
    studentSubjectDetailHref("mathematics", { q: "math", group: "core" }),
    "/student/subjects/mathematics?q=math&group=core",
  );
});
