import assert from "node:assert/strict";
import test from "node:test";

import { matchTutorImportSubjectId, suggestTutorImportMetadata } from "./import-suggest.ts";
import { tutorSubjectSearchAliases } from "./subject-search.ts";

test("Core Mathematics and Additional Mathematics stay distinct", () => {
  const core = suggestTutorImportMetadata("EPS Core Mathematics Teaching Pack 01_ Linear Equations.pdf");
  assert.equal(core.subject.status, "mapped");
  if (core.subject.status === "mapped") assert.equal(core.subject.label, "Core Mathematics");
  assert.equal(core.resourceKind.kind, "teaching_explanation");
  assert.equal(core.provenance.label, "EPS");
  assert.equal(core.needsAttention, false);

  const additional = suggestTutorImportMetadata("LM-add-maths-section-5-TVersion.pdf");
  assert.equal(additional.subject.status, "mapped");
  if (additional.subject.status === "mapped") assert.equal(additional.subject.label, "Additional Mathematics");
});

test("year detections keep retrieval level as SHS", () => {
  const yearOne = suggestTutorImportMetadata("Economics_LM_Y1_Section-6_TV.pdf");
  assert.equal(yearOne.levelCode, "shs");
  assert.equal(yearOne.yearHint, "1");
  assert.equal(yearOne.provenance.label, "");
});

test("WASSCE scope alone does not invent a WAEC publisher", () => {
  const social = suggestTutorImportMetadata("Social-Studies-Section-7_TV.pdf");
  assert.equal(social.curriculumCode, "");
  assert.equal(social.provenance.confidence, "none");
  const waecNamed = suggestTutorImportMetadata("WAEC_WASSCE_Social_Studies_Paper.pdf");
  assert.equal(waecNamed.provenance.label, "WAEC");
});

test("filename subject beats incidental body mentions of other subjects", () => {
  const body = [
    "Economics learning material Year 1",
    "Students may also revise Core Mathematics and Government topics from other packs.",
  ].join("\n");
  const economics = suggestTutorImportMetadata("Economics_LM_Y1_Section_A.pdf", body);
  assert.equal(economics.subject.status, "mapped");
  if (economics.subject.status === "mapped") assert.equal(economics.subject.label, "Economics");
});

test("conflicting filename subjects stay flagged without forcing a core subject", () => {
  const conflict = suggestTutorImportMetadata("Economics-and-Government-Revision.pdf");
  assert.equal(conflict.subject.status, "unsupported");
  if (conflict.subject.status === "unsupported") assert.equal(conflict.subject.reason, "conflict");
});

test("recognized electives match catalogue ids outside the four pilot subjects", () => {
  const subjects = [
    { id: "11111111-1111-4111-8111-111111111111", name: "Chemistry" },
    { id: "22222222-2222-4222-8222-222222222222", name: "English Language" },
    { id: "33333333-3333-4333-8333-333333333333", name: "Government" },
    { id: "44444444-4444-4444-8444-444444444444", name: "Mathematics" },
    { id: "55555555-5555-4555-8555-555555555555", name: "Mathematics (Elective)" },
    { id: "66666666-6666-4666-8666-666666666666", name: "Economics" },
    { id: "77777777-7777-4777-8777-777777777777", name: "Social Studies" },
    { id: "88888888-8888-4888-8888-888888888888", name: "Integrated Science" },
  ];
  const chemistry = suggestTutorImportMetadata("LM-Chemistry-Section-A-Year-1.pdf").subject;
  assert.deepEqual(matchTutorImportSubjectId(chemistry, subjects), {
    subjectId: "11111111-1111-4111-8111-111111111111",
    mapping: "matched",
  });
  const government = suggestTutorImportMetadata("Government_LM_Y1_Section-A.pdf").subject;
  assert.equal(matchTutorImportSubjectId(government, subjects).subjectId, "33333333-3333-4333-8333-333333333333");
  const economics = suggestTutorImportMetadata("Economics_LM_Y1_Section-4_TV.pdf").subject;
  assert.deepEqual(matchTutorImportSubjectId(economics, subjects), {
    subjectId: "66666666-6666-4666-8666-666666666666",
    mapping: "matched",
  });
  const conflict = suggestTutorImportMetadata("Economics-and-Government-Revision.pdf").subject;
  assert.deepEqual(matchTutorImportSubjectId(conflict, subjects), {
    subjectId: "",
    mapping: "conflict",
  });
  assert.equal(
    matchTutorImportSubjectId(suggestTutorImportMetadata("EPS Core Mathematics Teaching Pack.pdf").subject, subjects).subjectId,
    "44444444-4444-4444-8444-444444444444",
  );
  assert.equal(
    matchTutorImportSubjectId(suggestTutorImportMetadata("LM-add-maths-section-5-TVersion.pdf").subject, subjects).subjectId,
    "55555555-5555-4555-8555-555555555555",
  );
});

test("General Science stays unsupported because it is not a system catalogue subject", () => {
  const science = suggestTutorImportMetadata("LM-General-Science-section-5-LVersion.pdf");
  assert.equal(science.subject.status, "unsupported");
  if (science.subject.status === "unsupported") {
    assert.equal(science.subject.label, "General Science");
    assert.equal(science.subject.reason, "outside_pilot");
  }
});

test("syllabus, answer key and marking scheme suggestions stay separate", () => {
  assert.equal(suggestTutorImportMetadata("Mathematics-Syllabus.pdf").resourceKind.kind, "syllabus_objective");
  assert.equal(suggestTutorImportMetadata("social-studies-answer-key.pdf").resourceKind.kind, "answer_key");
  assert.equal(suggestTutorImportMetadata("english-marking-scheme.pdf").resourceKind.kind, "marking_scheme");
});

test("subject matching never invents a UUID for a label missing from the catalogue", () => {
  const subjects = [
    { id: "11111111-1111-4111-8111-111111111111", name: "Mathematics" },
    { id: "22222222-2222-4222-8222-222222222222", name: "English Language" },
  ];
  const missing = suggestTutorImportMetadata("Economics_LM_Y1_Section-4_TV.pdf").subject;
  assert.deepEqual(matchTutorImportSubjectId(missing, subjects), {
    subjectId: "",
    mapping: "unmatched",
  });
  const english = suggestTutorImportMetadata("EPS_English_Language_Teaching_Manual.pdf").subject;
  const matched = matchTutorImportSubjectId(english, subjects);
  assert.equal(matched.mapping, "matched");
  assert.equal(matched.subjectId, "22222222-2222-4222-8222-222222222222");
  assert.equal(
    matchTutorImportSubjectId(suggestTutorImportMetadata("EPS Core Mathematics Teaching Pack.pdf").subject, subjects).subjectId,
    "11111111-1111-4111-8111-111111111111",
  );
  assert.equal(
    matchTutorImportSubjectId(suggestTutorImportMetadata("LM-add-maths-section-5.pdf").subject, [{ id: "core-only", name: "Mathematics" }]).subjectId,
    "",
  );
});

test("subject search aliases cover government, economics, chemistry and elective mathematics", () => {
  assert.ok(tutorSubjectSearchAliases("Government").includes("gov"));
  assert.ok(tutorSubjectSearchAliases("Economics").includes("econ"));
  assert.ok(tutorSubjectSearchAliases("Chemistry").includes("chem"));
  assert.ok(tutorSubjectSearchAliases("Mathematics").includes("maths"));
  assert.equal(tutorSubjectSearchAliases("Mathematics").includes("add maths"), false);
  assert.ok(tutorSubjectSearchAliases("Mathematics (Elective)").includes("add maths"));
});
