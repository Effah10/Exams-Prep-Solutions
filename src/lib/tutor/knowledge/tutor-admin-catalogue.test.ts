import assert from "node:assert/strict";
import test from "node:test";

import { GHANA_WASSCE_CATALOGUE } from "../../content/ghana-wassce-catalogue.ts";
import { TUTOR_PILOT_SUBJECT_SLUGS } from "../answer/subject-route.ts";
import { matchTutorImportSubjectId, suggestTutorImportMetadata } from "./import-suggest.ts";
import { validateTutorDraft } from "./validate.ts";

/** Fixture with more than the four student-tutor pilot subjects. */
const ADMIN_CATALOGUE = GHANA_WASSCE_CATALOGUE.map((entry, index) => ({
  id: `${String(index + 1).padStart(8, "0")}-1111-4111-8111-111111111111`,
  name: entry.slug === "mathematics" ? "Mathematics" : entry.canonicalName,
  slug: entry.slug,
}));

test("tutor admin catalogue fixture includes subjects outside the student pilot", () => {
  const pilot = new Set<string>(TUTOR_PILOT_SUBJECT_SLUGS);
  const outside = ADMIN_CATALOGUE.filter((row) => !pilot.has(row.slug));
  assert.ok(outside.length > 4);
  assert.ok(outside.some((row) => row.slug === "economics"));
  assert.ok(outside.some((row) => row.slug === "government"));
  assert.ok(outside.some((row) => row.slug === "chemistry"));
});

test("Economics and Government drafts resolve to canonical catalogue ids for save validation", () => {
  const economics = ADMIN_CATALOGUE.find((row) => row.slug === "economics");
  const government = ADMIN_CATALOGUE.find((row) => row.slug === "government");
  assert.ok(economics && government);

  const economicsHint = suggestTutorImportMetadata("Economics_LM_Y1_Section-1_LV.pdf").subject;
  const economicsMatch = matchTutorImportSubjectId(economicsHint, ADMIN_CATALOGUE);
  assert.equal(economicsMatch.mapping, "matched");
  assert.equal(economicsMatch.subjectId, economics.id);

  const governmentHint = suggestTutorImportMetadata("Government_YEAR-2-1.pdf").subject;
  const governmentMatch = matchTutorImportSubjectId(governmentHint, ADMIN_CATALOGUE);
  assert.equal(governmentMatch.mapping, "matched");
  assert.equal(governmentMatch.subjectId, government.id);

  const draft = validateTutorDraft({
    documentTitle: "Economics LM Y1 Section 1 LV",
    subjectId: economicsMatch.subjectId,
    resourceKind: "teaching_explanation",
    countryCode: "GH",
    curriculumCode: "wassce",
    levelCode: "shs",
    languageCode: "en",
    provenanceLabel: "Client supplied learning material",
    provenanceNote: "",
    sourceUri: "",
    sections: [{ sectionLabel: "Page 1", pageStart: 1, pageEnd: 1, bodyText: "Introduction to Economics" }],
    expectedRevision: null,
  });
  assert.equal(draft.ok, true);
  if (draft.ok) assert.equal(draft.value.subjectId, economics.id);
});
