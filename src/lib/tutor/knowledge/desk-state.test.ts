import assert from "node:assert/strict";
import { test } from "node:test";

import { canApproveDisplayed, nextDeskStep, onTutorStale, parseTutorSourcePage, revisionForSave, titleFromFilename, tutorReloadSections, tutorSavePlan, tutorSavedSearchScope, tutorScopeReady, tutorSearchReady, tutorSearchView, tutorSectionRemoval, tutorSourceOffset } from "./desk-state.ts";
import { tutorPreviewDocuments } from "./desk-flow.ts";
import { extractTutorPlainText } from "./extract.ts";
import { previewTutorMatches } from "./preview.ts";
import type { TutorKnowledgeDocument } from "./types.ts";

const ORIGINAL = `--- page 2-3 ---
# Leaves
Plants make food using light in their leaves.

--- page ---
# Roots
Roots take in water. This section has no printed page.
`;

test("extraction keeps a printed page and leaves a missing page blank", () => {
  const extracted = extractTutorPlainText(ORIGINAL);
  assert.equal(extracted.sections.length, 2);
  assert.equal(extracted.sections[0].sectionLabel, "Leaves");
  assert.equal(extracted.sections[0].pageStart, 2);
  assert.equal(extracted.sections[0].pageEnd, 3);
  assert.equal(extracted.sections[1].sectionLabel, "Roots");
  assert.equal(extracted.sections[1].pageStart, null);
  assert.equal(extracted.sections[1].pageEnd, null);
  assert.equal(extracted.sections.some((section) => section.pageStart === 1), false);
});

test("an impossible page range is left blank instead of being repaired", () => {
  const extracted = extractTutorPlainText("--- page 8-2 ---\n# Later\nBody text is still kept.");
  assert.equal(extracted.sections[0].pageStart, null);
  assert.equal(extracted.sections[0].pageEnd, null);
  assert.equal(extracted.sections[0].bodyText, "Body text is still kept.");
});

test("the extractor does not decide syllabus or teaching", () => {
  const extracted = extractTutorPlainText("Learners should describe how plants make food.\n");
  assert.equal("resourceKind" in extracted, false);
  assert.equal(extracted.sections[0].pageStart, null);
});

test("a stale result keeps edits and does not retry approval", () => {
  const decision = onTutorStale();
  assert.equal(decision.preserveEdits, true);
  assert.equal(decision.offerLoadLatest, true);
  assert.equal(decision.retryApproval, false);
  assert.equal(nextDeskStep("stale"), "hold");
  assert.equal(nextDeskStep(""), "apply");
});

test("a correction draft does not reuse the approved revision", () => {
  const hash = "a".repeat(64);
  assert.equal(revisionForSave("approved", hash), null);
  assert.equal(revisionForSave("draft", hash), hash);
  assert.equal(canApproveDisplayed({ status: "draft", dirty: true, loadedRevision: hash }), false);
  assert.equal(canApproveDisplayed({ status: "draft", dirty: false, loadedRevision: hash }), true);
  assert.equal(canApproveDisplayed({ status: "approved", dirty: false, loadedRevision: hash }), false);
});

test("a filename title stays editable and scope stays empty until chosen", () => {
  assert.equal(titleFromFilename("social-studies_notes.txt"), "social studies notes");
  assert.equal(titleFromFilename("notes.md"), "notes");
  assert.equal(parseTutorSourcePage("2"), 2);
  assert.equal(parseTutorSourcePage("0"), 1);
  assert.equal(tutorSourceOffset(2), 20);
  assert.equal(tutorScopeReady({ countryCode: "", levelCode: "shs", languageCode: "en" }), false);
  assert.equal(tutorScopeReady({ countryCode: "GH", levelCode: "shs", languageCode: "en" }), true);
});

test("an incomplete staged file is saved without inventing scope", () => {
  const sections = [{ sectionLabel: "", pageStart: null, pageEnd: null, bodyText: "Roots take in water." }];
  const plan = tutorSavePlan({
    sourceId: null,
    documentTitle: "TUTOR TEST1",
    sections,
    subjectId: "",
    resourceKind: "",
    countryCode: "",
    curriculumCode: "",
    levelCode: "",
    languageCode: "",
    provenanceLabel: "",
    sourceUri: "",
  });
  assert.equal(plan.route, "workspace");
  assert.equal(plan.route === "workspace" && plan.issues.includes("subject"), true);
  assert.equal(tutorSearchReady({ countryCode: "", curriculumCode: "wassce", subjectId: "", levelCode: "shs", languageCode: "en" }), false);
});

test("a complete staged file becomes a real source and a saved source cannot drop its subject", () => {
  const sections = [{ sectionLabel: "Leaves", pageStart: 2 as const, pageEnd: 3 as const, bodyText: "Plants make food." }];
  const complete = {
    sourceId: null,
    documentTitle: "TUTOR TEST1",
    sections,
    subjectId: "22222222-2222-4222-8222-222222222222",
    resourceKind: "teaching_explanation",
    countryCode: "GH",
    curriculumCode: "wassce",
    levelCode: "shs",
    languageCode: "en",
    provenanceLabel: "WAEC syllabus",
    sourceUri: "",
  };
  assert.equal(tutorSavePlan(complete).route, "source");
  assert.equal(tutorSavePlan({ ...complete, sourceId: "22222222-2222-4222-8222-222222222222", subjectId: "" }).route, "invalid");
  assert.equal(tutorSavePlan({ ...complete, documentTitle: "  " }).route, "invalid");
});

test("a retrieval preview is matched passages, not an answer", () => {
  const document: TutorKnowledgeDocument = {
    versionId: "version",
    sectionId: "section",
    sourceId: "source",
    documentTitle: "Synthetic plant note",
    resourceKind: "teaching_explanation",
    sectionLabel: "Leaves",
    sectionOrder: 0,
    pageStart: 2,
    pageEnd: 3,
    countryCode: "GH",
    curriculumCode: "wassce",
    subjectId: "22222222-2222-4222-8222-222222222222",
    levelCode: "shs",
    languageCode: "en",
    versionNumber: 1,
    provenanceLabel: "Synthetic client note for a local test",
    status: "approved",
    bodyText: "Plants make food using light in their leaves.",
  };
  const preview = previewTutorMatches([document], {
    countryCode: "GH",
    curriculumCode: "wassce",
    subjectId: document.subjectId,
    levelCode: "shs",
    languageCode: "en",
    versionNumber: null,
    purpose: "teaching",
    query: "plants food light",
  });
  assert.equal(preview.answer, null);
  assert.equal(preview.answerVerified, false);
  assert.equal(preview.semanticSearch, false);
  assert.equal(preview.passages.length, 1);
  assert.equal(preview.passages[0].pageStart, 2);
});

test("reloading a replaced file uses the new extraction, not the stored sections", () => {
  const extracted = extractTutorPlainText("Replacement note.\n").sections;
  const stale = [{ sectionLabel: "Old", pageStart: null, pageEnd: null, bodyText: "Incomplete tutor note." }];
  const reloaded = tutorReloadSections({ workspace: { extractionReviewed: false, sections: stale }, extracted });
  assert.equal(reloaded.some((section) => section.bodyText.includes("Incomplete tutor note")), false);
  assert.equal(reloaded.some((section) => section.bodyText.includes("Replacement note")), true);
  assert.deepEqual(tutorReloadSections({ workspace: { extractionReviewed: true, sections: stale }, extracted }), stale);
  assert.deepEqual(tutorReloadSections({ workspace: null, extracted }), extracted);
});

test("search uses the saved scope and material type, not a second copy of the form", () => {
  const saved = tutorSavedSearchScope({
    countryCode: "GH",
    curriculumCode: "wassce",
    subjectId: "22222222-2222-4222-8222-222222222222",
    levelCode: "shs",
    languageCode: "en",
    resourceKind: "teaching_explanation",
  });
  assert.equal(saved.ready, true);
  assert.equal(saved.countryCode, "GH");
  assert.equal(saved.resourceKind, "teaching_explanation");
  assert.equal(tutorSavedSearchScope({ ...saved, resourceKind: "" }).ready, false);
  assert.equal(tutorSearchView({ approvedCount: 0, passages: 0 }), "none");
  assert.equal(tutorSearchView({ approvedCount: 2, passages: 0 }), "nomatch");
  assert.equal(tutorSearchView({ approvedCount: 2, passages: 1 }), "hits");
  const documents = [
    { resourceKind: "teaching_explanation", body: "blocked drains" },
    { resourceKind: "syllabus_objective", body: "blocked drains appear only in the syllabus note" },
  ];
  assert.equal(tutorPreviewDocuments(documents, "teaching_explanation").length, 1);
  assert.equal(tutorPreviewDocuments(documents, "teaching_explanation")[0]?.body, "blocked drains");
  assert.equal(tutorPreviewDocuments(documents, "").length, 2);
});

test("an empty new section is removed at once and a populated section asks first", () => {
  assert.equal(tutorSectionRemoval({ added: true, sectionLabel: "", pageStart: "", pageEnd: "", bodyText: "" }), "immediate");
  assert.equal(tutorSectionRemoval({ added: true, sectionLabel: "Leaves", pageStart: "2", pageEnd: "3", bodyText: "Kept text" }), "confirm");
  assert.equal(tutorSectionRemoval({ added: false, sectionLabel: "", pageStart: "", pageEnd: "", bodyText: "" }), "confirm");
});
