/**
 * Clearly labelled synthetic teaching fixtures for automated tests and the smoke script.
 * These are never uploaded or approved in the hosted database by the pilot.
 */

import type { TutorKnowledgeDocument } from "../knowledge/types.ts";

export const TUTOR_ANSWER_FIXTURE_SUBJECT = "22222222-2222-4222-8222-222222222222";

const scope = {
  countryCode: "GH",
  curriculumCode: "wassce",
  subjectId: TUTOR_ANSWER_FIXTURE_SUBJECT,
  levelCode: "shs",
  languageCode: "en",
  versionNumber: 1,
  provenanceLabel: "Synthetic tutor answer fixture",
  status: "approved" as const,
};

export const TUTOR_ANSWER_TEACHING_FIXTURES: TutorKnowledgeDocument[] = [
  {
    ...scope,
    versionId: "fixture-version-teach",
    sectionId: "fixture-teach-1",
    sourceId: "fixture-source-teach",
    documentTitle: "Synthetic plant teaching note",
    resourceKind: "teaching_explanation",
    sectionLabel: "Leaves",
    sectionOrder: 0,
    pageStart: 2,
    pageEnd: 3,
    bodyText: "SYNTHETIC_TEACHING Plants make food using light in their leaves. This is a local test fixture, not a curriculum file.",
  },
  {
    ...scope,
    versionId: "fixture-version-syllabus",
    sectionId: "fixture-syllabus-1",
    sourceId: "fixture-source-syllabus",
    documentTitle: "Synthetic plant syllabus",
    resourceKind: "syllabus_objective",
    sectionLabel: "Objective 1",
    sectionOrder: 0,
    pageStart: 4,
    pageEnd: 4,
    bodyText: "SYNTHETIC_SYLLABUS Learners should describe how plants make food. This objective is not an explanation.",
  },
  {
    ...scope,
    countryCode: "NG",
    versionId: "fixture-version-ng",
    sectionId: "fixture-ng-1",
    sourceId: "fixture-source-ng",
    documentTitle: "Synthetic Nigeria note",
    resourceKind: "teaching_explanation",
    sectionLabel: "Other",
    sectionOrder: 0,
    pageStart: 1,
    pageEnd: 1,
    bodyText: "SYNTHETIC_NIGERIA Plants make food using light in Nigeria only.",
  },
  {
    ...scope,
    status: "withdrawn",
    versionId: "fixture-version-withdrawn",
    sectionId: "fixture-withdrawn-1",
    sourceId: "fixture-source-withdrawn",
    documentTitle: "Synthetic withdrawn note",
    resourceKind: "teaching_explanation",
    sectionLabel: "Hidden",
    sectionOrder: 0,
    pageStart: 9,
    pageEnd: 9,
    bodyText: "SYNTHETIC_WITHDRAWN Plants make food using light. This text is withdrawn.",
  },
];

export const TUTOR_ANSWER_SMOKE_QUESTION = "How do plants make food using light?";
