import assert from "node:assert/strict";
import test from "node:test";

import { buildExamCatalogueEntries, canAutoPair, fullExamMatchFingerprint, staffPairCompatible } from "./full-exam-pairing.ts";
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

test("a staff pair is withheld once the papers disagree on year, body, examination, country or provenance", () => {
  const objective = paper({ id: "o1", paperType: "objective", subjectId: "s1", subjectName: "Biology" });
  const theory = paper({ id: "t1", paperType: "theory", subjectId: "s1", subjectName: "Biology", questionCount: 10 });
  const pairs = [{ id: "p", objectivePaperId: "o1", theoryPaperId: "t1" }];
  assert.equal(staffPairCompatible(objective, theory), true);
  for (const change of [
    { year: 2019 },
    { examBody: "NECO" },
    { examination: "SSCE" },
    { countryCode: "NG" },
    { sourceClassification: "practice_adaptation" as const },
    { componentOnly: true },
  ]) {
    const changed = { ...theory, ...change };
    assert.equal(staffPairCompatible(objective, changed), false, JSON.stringify(change));
    assert.equal(buildExamCatalogueEntries([objective, changed], pairs).filter((e) => e.kind === "full_exam").length, 0);
  }
  // A field recorded on only one paper is not a conflict.
  assert.equal(staffPairCompatible(objective, { ...theory, examBody: null, countryCode: null }), true);
  assert.equal(staffPairCompatible(objective, { ...theory, sourceClassification: "official_past_paper" }), true);
});

test("component-only papers never pair, automatically or through staff", () => {
  const objective = paper({ id: "o1", paperType: "objective", subjectId: "s1", subjectName: "English", componentOnly: true });
  const theory = paper({ id: "t1", paperType: "theory", subjectId: "s1", subjectName: "English", questionCount: 10 });
  assert.equal(fullExamMatchFingerprint(objective), null);
  assert.equal(canAutoPair(objective, theory), false);
  const staff = buildExamCatalogueEntries([objective, theory], [{ id: "p", objectivePaperId: "o1", theoryPaperId: "t1" }]);
  assert.deepEqual(staff.map((e) => e.kind), ["single", "single"]);
});

test("a paper staff paired elsewhere is never auto-paired, even when that pairing is withheld", () => {
  const objective = paper({ id: "o1", paperType: "objective", subjectId: "s1", subjectName: "Physics", staffPaired: true });
  const theory = paper({ id: "t1", paperType: "theory", subjectId: "s1", subjectName: "Physics", questionCount: 10 });
  assert.equal(canAutoPair(objective, theory), false);
  assert.equal(buildExamCatalogueEntries([objective, theory]).filter((e) => e.kind === "full_exam").length, 0);
  const listed = buildExamCatalogueEntries(
    [{ ...objective, staffPaired: false }, theory, paper({ id: "t2", paperType: "theory", subjectId: "s1", subjectName: "Physics", year: 2018 })],
    [{ id: "p", objectivePaperId: "o1", theoryPaperId: "t2" }],
  );
  assert.equal(listed.filter((e) => e.kind === "full_exam").length, 0);
});

test("a confirmed English group appears once and hides its component cards", () => {
  const papers = [
    paper({ id: "p1a", paperType: "objective", subjectId: "eng", subjectName: "English Language", year: 2016, questionCount: 50, durationMinutes: 60 }),
    paper({ id: "p1b", paperType: "objective", subjectId: "eng", subjectName: "English Language", year: 2016, questionCount: 30, durationMinutes: 40 }),
    paper({ id: "p2", paperType: "theory", subjectId: "eng", subjectName: "English Language", year: 2016, questionCount: 7, durationMinutes: 150, answerCount: 3 }),
  ];
  const entries = buildExamCatalogueEntries(papers, [], [{
    id: "g2016",
    profileKey: "english_language",
    expectedComponents: ["p1_part_a", "p1_part_b", "p2_complete"],
    structureConfirmed: true,
    members: [
      { paperId: "p1a", componentKey: "p1_part_a", componentLabel: "Paper 1 Part A", componentOrder: 1 },
      { paperId: "p1b", componentKey: "p1_part_b", componentLabel: "Paper 1 Part B", componentOrder: 2 },
      { paperId: "p2", componentKey: "p2_complete", componentLabel: "Paper 2 Theory", componentOrder: 3 },
    ],
  }]);
  assert.equal(entries.length, 1);
  assert.equal(entries[0]?.kind, "component_exam");
  if (entries[0]?.kind === "component_exam") {
    assert.equal(entries[0].complete, true);
    assert.deepEqual(entries[0].components.map((component) => component.componentKey), ["p1_part_a", "p1_part_b", "p2_complete"]);
  }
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
