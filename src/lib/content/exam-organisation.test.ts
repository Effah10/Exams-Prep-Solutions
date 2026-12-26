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
} from "./exam-organisation.ts";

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
    headingText: "English Language",
    questionNumbers: [],
    structureProfile: "english_language_paper1",
    structureLabel: "Paper 1: Objective",
  });
  assert.equal(combined.componentKey, "p1_complete");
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
