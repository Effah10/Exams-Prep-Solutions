import assert from "node:assert/strict";
import test from "node:test";

import {
  adminGroupStatus,
  groupAdminPapers,
  organisationIdentityKey,
  organisationRowIdentity,
  expectedComponentsFromConfirmed,
  profileForSubject,
  suggestComponentFromSource,
  suggestSittingComponents,
  validateExamAssociation,
  canonicalComponentOrder,
} from "./exam-organisation.ts";

test("only canonical core subjects receive specialist profiles", () => {
  assert.equal(profileForSubject("Literature in English"), "standard_objective_theory");
  assert.equal(profileForSubject("Mathematics (Elective)"), "standard_objective_theory");
  assert.equal(profileForSubject("Mathematics", "mathematics-elective"), "standard_objective_theory");
  assert.equal(profileForSubject("Mathematics (Core)", "mathematics"), "core_mathematics");
  assert.equal(profileForSubject("English Language", "english-language"), "english_language");
});

test("Integrated Science includes a confirmed practical after theory", () => {
  const expected = expectedComponentsFromConfirmed("integrated_science", ["practical", "objective", "theory"]);
  assert.deepEqual(expected, ["objective", "theory", "practical"]);
  assert.equal(canonicalComponentOrder("integrated_science", "practical", expected), 3);
  assert.deepEqual(expectedComponentsFromConfirmed("integrated_science", ["objective", "theory"]), ["objective", "theory"]);
});

test("English source headings suggest components without assuming Part A", () => {
  const objective = suggestComponentFromSource({
    subjectName: "English Language",
    paperType: "objective",
    headingText: "ENGLISH LANGUAGE 2016 MAY JUNE\nOBJECTIVE",
    questionNumbers: [1, 2, 50],
  });
  assert.equal(objective.componentKey, "p1_part_a");
  assert.equal(objective.componentLabel, "Objective");
  const partB = suggestComponentFromSource({
    subjectName: "English Language",
    paperType: "objective",
    headingText: "PART B: LITERATURE OBJECTIVE (PRACTICE SET)",
    questionNumbers: [51, 80],
  });
  assert.equal(partB.componentKey, "p1_part_b");
  const theory = suggestComponentFromSource({
    subjectName: "English Language",
    paperType: "theory",
    headingText: "PAPER 2: THEORY\nSECTION A: ESSAY WRITING",
    questionNumbers: [1, 7],
  });
  assert.equal(theory.componentKey, "p2_complete");
  const combined = suggestComponentFromSource({
    subjectName: "English Language",
    paperType: "objective",
    headingText: "PAPER 1 OBJECTIVE PART A AND PART B LITERATURE",
    questionNumbers: [],
    structureProfile: "english_language_paper1",
    structureLabel: "Paper 1: Objective",
    structureComponents: ["p1_part_a", "p1_part_b"],
  });
  assert.equal(combined.componentKey, "p1_complete");
  const mistagged = suggestComponentFromSource({
    subjectName: "English Language",
    paperType: "objective",
    headingText: "English Language OBJECTIVE",
    questionNumbers: [],
    structureProfile: "english_language_paper1",
    structureLabel: "Paper 1: Objective",
  });
  assert.equal(mistagged.componentKey, "p1_part_a");
});

test("English 2016 split sitting assigns Part A, Part B and Paper 2 in canonical order", () => {
  const papers = [
    { id: "lit", subjectName: "English Language", year: 2016, session: "may_june", paperType: "objective", title: "Literature objective", durationMinutes: 40, questionCount: 30 },
    { id: "th", subjectName: "English Language", year: 2016, session: "may_june", paperType: "theory", title: "Paper 2 theory", durationMinutes: 150, questionCount: 7 },
    { id: "obj", subjectName: "English Language", year: 2016, session: "may_june", paperType: "objective", title: "Objective", durationMinutes: 60, questionCount: 50, structureProfile: "english_language_paper1", structureLabel: "Paper 1: Objective", structureComponents: ["p1_part_a", "p1_part_b"] },
  ];
  const suggestions = suggestSittingComponents(papers);
  assert.equal(suggestions.obj?.componentKey, "p1_part_a");
  assert.equal(suggestions.lit?.componentKey, "p1_part_b");
  assert.equal(suggestions.th?.componentKey, "p2_complete");
  const preview = validateExamAssociation({
    papers,
    components: { obj: "p1_part_a", lit: "p1_part_b", th: "p2_complete" },
  });
  assert.equal(preview.ready, true);
  assert.deepEqual(preview.members.map((member) => [member.componentKey, member.componentOrder]), [
    ["p1_part_a", 1],
    ["p1_part_b", 2],
    ["p2_complete", 3],
  ]);
  assert.equal(canonicalComponentOrder("english_language", "p2_complete", ["p1_part_a", "p1_part_b", "p2_complete"]), 3);
  assert.equal(canonicalComponentOrder("english_language", "p2_complete", ["p1_complete", "p2_complete"]), 2);
  const mixed = validateExamAssociation({
    papers,
    components: { obj: "p1_complete", lit: "p1_part_b", th: "p2_complete" },
  });
  assert.equal(mixed.ready, false);
  assert.equal(mixed.issues.some((issue) => issue.code === "english_shape"), true);
});

test("missing sessions stay ungrouped and unconfirmed structures are not incomplete", () => {
  assert.equal(organisationIdentityKey({
    subjectId: "s1", year: 2016, session: null, countryCode: "GH", examBody: "WAEC",
    examination: "WASSCE", sourceClassification: "official_past_paper", candidateCategory: null, examVersion: null,
  }), null);
  const groups = groupAdminPapers([
    {
      id: "a", subjectId: "s1", subjectName: "Social Studies", year: 2026, session: "may_june",
      countryCode: "GH", examBody: "WAEC", examination: "WASSCE", sourceClassification: "official_past_paper",
      candidateCategory: null, examVersion: null, paperType: "objective", status: "published", paperNumber: "1",
    },
    {
      id: "b", subjectId: "s1", subjectName: "Social Studies", year: 2026, session: null,
      countryCode: "GH", examBody: "WAEC", examination: "WASSCE", sourceClassification: "official_past_paper",
      candidateCategory: null, examVersion: null, paperType: "theory", status: "draft", paperNumber: "2",
    },
  ]);
  assert.equal(groups.length, 2);
  assert.equal(adminGroupStatus(groups[0]!), "unconfirmed");
  assert.equal(organisationRowIdentity({ subjectName: "English Language", year: 2016, session: null }), null);
  assert.notEqual(
    organisationRowIdentity({ subjectName: "English Language", year: 2016, session: "may_june", countryCode: "GH" }),
    organisationRowIdentity({ subjectName: "English Language", year: 2016, session: "nov_dec", countryCode: "GH" }),
  );
  assert.equal(profileForSubject("Core Mathematics"), "core_mathematics");
  assert.equal(profileForSubject("Integrated Science"), "integrated_science");
  assert.deepEqual(expectedComponentsFromConfirmed("english_language", ["p1_complete", "p2_complete"]), ["p1_complete", "p2_complete"]);
  assert.deepEqual(expectedComponentsFromConfirmed("english_language", ["p1_part_a", "p2_complete"]), ["p1_part_a", "p1_part_b", "p2_complete"]);
});
