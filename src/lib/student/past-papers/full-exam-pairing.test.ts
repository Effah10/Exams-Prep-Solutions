import assert from "node:assert/strict";
import test from "node:test";

import { buildExamCatalogueEntries, canAutoPair, fullExamMatchFingerprint } from "./full-exam-pairing.ts";
import type { StudentExamPaperWithMatch } from "./full-exam-pairing.ts";

function paper(partial: Partial<StudentExamPaperWithMatch> & Pick<StudentExamPaperWithMatch, "id" | "paperType" | "subjectId" | "subjectName">): StudentExamPaperWithMatch {
  return {
    title: null,
    year: 2022,
    paperNumber: "1",
    durationMinutes: 60,
    instructions: null,
    questionCount: 50,
    answerCount: null,
    totalMarks: null,
    startable: true,
    reason: null,
    subjectSlug: "social-studies",
    resumeAttemptId: null,
    examBody: "WAEC",
    examination: "WASSCE",
    session: "may_june",
    countryCode: "GH",
    ...partial,
  };
}

test("year and subject alone cannot auto-pair", () => {
  const objective = paper({
    id: "o1",
    paperType: "objective",
    subjectId: "s1",
    subjectName: "Social Studies",
    examBody: null,
    examination: null,
    session: null,
    countryCode: null,
    paperNumber: null,
  });
  const theory = paper({
    id: "t1",
    paperType: "theory",
    subjectId: "s1",
    subjectName: "Social Studies",
    examBody: null,
    examination: null,
    session: null,
    countryCode: null,
    paperNumber: null,
    durationMinutes: 90,
    questionCount: 10,
  });
  assert.equal(fullExamMatchFingerprint(objective), null);
  assert.equal(canAutoPair(objective, theory), false);
  const entries = buildExamCatalogueEntries([objective, theory]);
  assert.equal(entries.filter((e) => e.kind === "full_exam").length, 0);
  assert.equal(entries.filter((e) => e.kind === "single").length, 2);
});

test("two papers with an unknown session never auto-pair, even when every other field matches", () => {
  const objective = paper({ id: "o1", paperType: "objective", subjectId: "s1", subjectName: "Social Studies", session: null });
  const theory = paper({ id: "t1", paperType: "theory", subjectId: "s1", subjectName: "Social Studies", session: null, questionCount: 10 });
  assert.equal(fullExamMatchFingerprint(objective), null);
  assert.equal(canAutoPair(objective, theory), false);
  assert.equal(buildExamCatalogueEntries([objective, theory]).filter((e) => e.kind === "full_exam").length, 0);
  // An explicit staff pairing remains an intentional decision.
  const staff = buildExamCatalogueEntries([objective, theory], [{ id: "p", objectivePaperId: "o1", theoryPaperId: "t1" }]);
  assert.equal(staff.filter((e) => e.kind === "full_exam").length, 1);
});

test("an official paper and a practice adaptation of the same sitting never auto-pair", () => {
  const entries = buildExamCatalogueEntries([
    paper({ id: "obj", paperType: "objective", subjectId: "s1", subjectName: "English", sourceClassification: "official_past_paper" }),
    paper({ id: "th", paperType: "theory", subjectId: "s1", subjectName: "English", paperNumber: "2", sourceClassification: "practice_adaptation" }),
  ]);
  assert.deepEqual(entries.map((entry) => entry.kind), ["single", "single"]);
});

test("unique 2022 pair becomes one Full exam card", () => {
  const objective = paper({ id: "o1", paperType: "objective", subjectId: "s1", subjectName: "Social Studies" });
  const theory = paper({
    id: "t1",
    paperType: "theory",
    subjectId: "s1",
    subjectName: "Social Studies",
    durationMinutes: 90,
    questionCount: 10,
  });
  const entries = buildExamCatalogueEntries([objective, theory]);
  assert.equal(entries.length, 1);
  assert.equal(entries[0]?.kind, "full_exam");
  if (entries[0]?.kind === "full_exam") {
    assert.equal(entries[0].objective.id, "o1");
    assert.equal(entries[0].theory.id, "t1");
    assert.equal(entries[0].staffPaired, false);
  }
});

test("Objective Paper 1 and Theory Paper 2 from the same sitting still auto-pair", () => {
  const objective = paper({
    id: "o1",
    paperType: "objective",
    subjectId: "s1",
    subjectName: "Social Studies",
    paperNumber: "1",
  });
  const theory = paper({
    id: "t1",
    paperType: "theory",
    subjectId: "s1",
    subjectName: "Social Studies",
    paperNumber: "2",
    durationMinutes: 90,
    questionCount: 10,
  });
  assert.equal(canAutoPair(objective, theory), true);
  const entries = buildExamCatalogueEntries([objective, theory]);
  assert.equal(entries.filter((e) => e.kind === "full_exam").length, 1);
});

test("ambiguous matches stay separate unless staff-paired", () => {
  const o1 = paper({ id: "o1", paperType: "objective", subjectId: "s1", subjectName: "Social Studies", paperNumber: null });
  const o2 = paper({ id: "o2", paperType: "objective", subjectId: "s1", subjectName: "Social Studies", paperNumber: null });
  const t1 = paper({ id: "t1", paperType: "theory", subjectId: "s1", subjectName: "Social Studies", paperNumber: null, questionCount: 10 });
  const auto = buildExamCatalogueEntries([o1, o2, t1]);
  assert.equal(auto.filter((e) => e.kind === "full_exam").length, 0);
  assert.equal(auto.filter((e) => e.kind === "single").length, 3);

  const staff = buildExamCatalogueEntries([o1, o2, t1], [
    { id: "pair1", objectivePaperId: "o1", theoryPaperId: "t1" },
  ]);
  assert.equal(staff.filter((e) => e.kind === "full_exam").length, 1);
  assert.equal(staff.filter((e) => e.kind === "single").length, 1);
  assert.equal(staff.find((e) => e.kind === "single" && e.paper.id === "o2")?.kind, "single");
});

test("candidate category and exam version must match, for automatic and staff pairs", () => {
  const school = paper({ id: "o1", paperType: "objective", subjectId: "s1", subjectName: "Social Studies", candidateCategory: "school" });
  const privateTheory = paper({ id: "t1", paperType: "theory", subjectId: "s1", subjectName: "Social Studies", candidateCategory: "private", questionCount: 10 });
  assert.equal(canAutoPair(school, privateTheory), false);
  const staffAcrossCategories = buildExamCatalogueEntries([school, privateTheory], [{ id: "pair1", objectivePaperId: "o1", theoryPaperId: "t1" }]);
  assert.equal(staffAcrossCategories.filter((e) => e.kind === "full_exam").length, 0);

  const versionA = paper({ id: "o2", paperType: "objective", subjectId: "s1", subjectName: "Social Studies", examVersion: "Version A" });
  const versionB = paper({ id: "t2", paperType: "theory", subjectId: "s1", subjectName: "Social Studies", examVersion: "Version B", questionCount: 10 });
  assert.equal(canAutoPair(versionA, versionB), false);
  const sameVersion = paper({ id: "t3", paperType: "theory", subjectId: "s1", subjectName: "Social Studies", examVersion: "version a", questionCount: 10 });
  assert.equal(canAutoPair(versionA, sameVersion), true);
});

test("existing mixed paper preferred over full-exam twin cards", () => {
  const mixed = paper({ id: "m1", paperType: "mixed", subjectId: "s1", subjectName: "Social Studies", questionCount: 60 });
  const objective = paper({ id: "o1", paperType: "objective", subjectId: "s1", subjectName: "Social Studies" });
  const theory = paper({ id: "t1", paperType: "theory", subjectId: "s1", subjectName: "Social Studies", questionCount: 10 });
  const entries = buildExamCatalogueEntries([mixed, objective, theory]);
  assert.equal(entries.some((e) => e.kind === "mixed" && e.paper.id === "m1"), true);
  assert.equal(entries.filter((e) => e.kind === "full_exam").length, 0);
  assert.equal(entries.filter((e) => e.kind === "single").length, 2);
});
