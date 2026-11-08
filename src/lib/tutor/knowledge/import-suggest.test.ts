import assert from "node:assert/strict";
import test from "node:test";

import { matchTutorImportSubjectId, suggestTutorImportMetadata } from "./import-suggest.ts";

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
  assert.equal(economics.subject.status, "unsupported");
  if (economics.subject.status === "unsupported") {
    assert.equal(economics.subject.label, "Economics");
    assert.equal(economics.subject.reason, "outside_pilot");
  }
});

test("conflicting filename subjects stay flagged without forcing a core subject", () => {
  const conflict = suggestTutorImportMetadata("Economics-and-Government-Revision.pdf");
  assert.equal(conflict.subject.status, "unsupported");
  if (conflict.subject.status === "unsupported") assert.equal(conflict.subject.reason, "conflict");
});

test("catalogue subjects outside the tutor pilot are not_tutor_enabled when present", () => {
  const subjects = [
    { id: "11111111-1111-4111-8111-111111111111", name: "Chemistry" },
    { id: "22222222-2222-4222-8222-222222222222", name: "English Language" },
  ];
  const hint = suggestTutorImportMetadata("LM-Chemistry-Section-A-Year-1.pdf").subject;
  assert.deepEqual(matchTutorImportSubjectId(hint, subjects), {
    subjectId: "",
    mapping: "not_tutor_enabled",
  });
});

test("General Science and Economics are flagged instead of forced into pilot subjects", () => {
  const science = suggestTutorImportMetadata("LM-General-Science-section-5-LVersion.pdf");
  assert.equal(science.subject.status, "unsupported");
  if (science.subject.status === "unsupported") {
    assert.equal(science.subject.label, "General Science");
    assert.equal(science.subject.reason, "outside_pilot");
  }
  const economics = suggestTutorImportMetadata("Economics_LM_Y1_Section-6_TV.pdf");
  assert.equal(economics.subject.status, "unsupported");
  if (economics.subject.status === "unsupported") assert.equal(economics.subject.label, "Economics");
});

test("syllabus, answer key and marking scheme suggestions stay separate", () => {
  assert.equal(suggestTutorImportMetadata("Mathematics-Syllabus.pdf").resourceKind.kind, "syllabus_objective");
  assert.equal(suggestTutorImportMetadata("social-studies-answer-key.pdf").resourceKind.kind, "answer_key");
  assert.equal(suggestTutorImportMetadata("english-marking-scheme.pdf").resourceKind.kind, "marking_scheme");
});

test("subject matching never invents a UUID for an unsupported label", () => {
  const subjects = [
    { id: "11111111-1111-4111-8111-111111111111", name: "Mathematics" },
    { id: "22222222-2222-4222-8222-222222222222", name: "English Language" },
  ];
  const unsupported = suggestTutorImportMetadata("Economics_LM_Y1_Section-4_TV.pdf").subject;
  assert.deepEqual(matchTutorImportSubjectId(unsupported, subjects), {
    subjectId: "",
    mapping: "unsupported",
  });
  const english = suggestTutorImportMetadata("EPS_English_Language_Teaching_Manual.pdf").subject;
  const matched = matchTutorImportSubjectId(english, subjects);
  assert.equal(matched.mapping, "matched");
  assert.equal(matched.subjectId, "22222222-2222-4222-8222-222222222222");
});
