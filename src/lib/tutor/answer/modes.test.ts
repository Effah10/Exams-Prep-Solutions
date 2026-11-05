import assert from "node:assert/strict";
import { test } from "node:test";

import type { TutorKnowledgeDocument, TutorPassage } from "../knowledge/types.ts";
import { clipPassage, tutorQueryTokens } from "../knowledge/retrieve.ts";
import {
  CONCORD_FRESH_QUESTION,
  CONCORD_LIVE_ANSWER,
  CONCORD_LIVE_BOOKS_ANSWER,
  CONCORD_LIVE_PAGE_14_BODY,
  CONCORD_LIVE_PAGE_15_BODY,
  CONCORD_LIVE_QUESTION,
  CONCORD_MANUAL_EXAMPLE_ANSWER,
  CONCORD_MANUAL_EXAMPLE_QUESTION,
} from "./concord-live-fixture.ts";
import { TUTOR_ANSWER_FIXTURE_SUBJECT, TUTOR_ANSWER_TEACHING_FIXTURES } from "./fixtures.ts";
import type { TheoryAssessmentProvider } from "../../ai/theory-assessment/types.ts";
import {
  assessAnswerClaimSupport,
  buildTutorGroundingDiagnostics,
  canReturnVerifiedExternal,
  classifyTutorQuestion,
  passagesRelevantToQuestion,
  resolveTutorAnswerMode,
  splitTutorQuestionParts,
  stripUnvalidatedApprovedSourceAttribution,
  suspectTeachingConflict,
  TUTOR_CLAIM_SUPPORT_LIMITATION,
  TUTOR_EXTERNAL_SEARCH_DISABLED,
} from "./modes.ts";
import { answerFromDocuments, tutorAnswerNeedsProvider } from "./pipeline.ts";
import { createTutorFakeProvider } from "./providers/fake.ts";

const mathSubject = TUTOR_ANSWER_FIXTURE_SUBJECT;
const scienceSubject = "33333333-3333-4333-8333-333333333333";

const scope = {
  countryCode: "GH",
  curriculumCode: "wassce",
  subjectId: mathSubject,
  levelCode: "shs",
  languageCode: "en",
};

const options = { timeoutMs: 5_000, maxOutputTokens: 400 };
const allowlistOptions = { ...options, allowSupplementary: true };

function passageFrom(document: TutorKnowledgeDocument, overlap = 1, text = document.bodyText.slice(0, 700)): TutorPassage {
  return {
    role: "reference",
    untrusted: true,
    versionId: document.versionId,
    sectionId: document.sectionId,
    sourceId: document.sourceId,
    documentTitle: document.documentTitle,
    resourceKind: document.resourceKind,
    sectionLabel: document.sectionLabel,
    sectionOrder: document.sectionOrder,
    pageStart: document.pageStart,
    pageEnd: document.pageEnd,
    countryCode: document.countryCode,
    curriculumCode: document.curriculumCode,
    subjectId: document.subjectId,
    levelCode: document.levelCode,
    languageCode: document.languageCode,
    versionNumber: document.versionNumber,
    provenanceLabel: document.provenanceLabel,
    overlap,
    text,
    supportText: document.bodyText,
    truncated: document.bodyText.length > text.length,
  };
}

test("verified_external stays reserved until a real search returns evidence", () => {
  assert.equal(canReturnVerifiedExternal(TUTOR_EXTERNAL_SEARCH_DISABLED), false);
  assert.equal(canReturnVerifiedExternal({ enabled: true, retrievedEvidence: false }), false);
  assert.equal(canReturnVerifiedExternal({ enabled: false, retrievedEvidence: true }), false);
  assert.equal(
    resolveTutorAnswerMode({
      status: "answered",
      citationCount: 0,
      usedSupplementary: false,
      externalSearch: TUTOR_EXTERNAL_SEARCH_DISABLED,
    }),
    "insufficient_evidence",
  );
});

test("source-supported answers keep citations from retrieved teaching passages only", async () => {
  const outcome = await answerFromDocuments(
    TUTOR_ANSWER_TEACHING_FIXTURES,
    { ...scope, question: "plants food light" },
    createTutorFakeProvider("ok"),
    options,
  );
  assert.ok(outcome.status === "succeeded");
  assert.equal(outcome.result.answerMode, "source_supported");
  assert.equal(outcome.result.status, "answered");
  assert.equal(outcome.result.citations.length, 1);
  assert.equal(outcome.result.citations[0]?.sectionId, "fixture-teach-1");
  assert.equal(outcome.result.supplementaryAnswer, null);
  assert.match(outcome.result.answer ?? "", /SYNTHETIC_TEACHING|approved note/i);
});

test("a relevant but unsupported teaching passage does not invent a source-supported answer", async () => {
  const weakTeaching: TutorKnowledgeDocument = {
    ...TUTOR_ANSWER_TEACHING_FIXTURES[0],
    sectionId: "fixture-weak-1",
    bodyText: "SYNTHETIC_TEACHING This note discusses classroom seating and stationery only.",
  };
  const prepared = {
    teaching: [passageFrom(weakTeaching, 1)],
    syllabus: [],
    queryTruncated: false,
    teachingOmitted: false,
    reason: null as null,
  };
  assert.equal(passagesRelevantToQuestion("plants food light photosynthesis chlorophyll", prepared.teaching), false);

  const blocked = await answerFromDocuments(
    [weakTeaching],
    { ...scope, question: "plants food light photosynthesis chlorophyll" },
    createTutorFakeProvider("ok"),
    options,
    null,
    prepared,
  );
  assert.ok(blocked.status === "succeeded");
  assert.equal(blocked.providerCalled, false);
  assert.equal(blocked.result.answerMode, "insufficient_evidence");
  assert.equal(blocked.result.insufficientReason, "insufficient_passage_support");

  const labelled = await answerFromDocuments(
    [weakTeaching],
    { ...scope, question: "plants food light photosynthesis chlorophyll" },
    createTutorFakeProvider("ok"),
    allowlistOptions,
    null,
    prepared,
  );
  assert.ok(labelled.status === "succeeded");
  assert.equal(labelled.providerCalled, true);
  assert.equal(labelled.result.answerMode, "supplementary_explanation");
  assert.equal(labelled.result.citations.length, 0);
  assert.match(labelled.result.answer ?? "", /General SHS explanation/i);
});

test("an in-scope learning question with no teaching notes may use a labelled supplementary explanation", async () => {
  const empty = await answerFromDocuments(
    [],
    { ...scope, question: "Explain subject-verb concord in a short paragraph." },
    createTutorFakeProvider("ok"),
    options,
  );
  assert.ok(empty.status === "succeeded");
  assert.equal(empty.providerCalled, false);
  assert.equal(empty.result.insufficientReason, "no_approved_match");

  const supplementary = await answerFromDocuments(
    [],
    { ...scope, question: "Explain subject-verb concord in a short paragraph." },
    createTutorFakeProvider("ok"),
    allowlistOptions,
  );
  assert.ok(supplementary.status === "succeeded");
  assert.equal(supplementary.providerCalled, true);
  assert.equal(supplementary.result.answerMode, "supplementary_explanation");
  assert.equal(supplementary.result.citations.length, 0);
  assert.equal(tutorAnswerNeedsProvider({ ...scope, question: "Explain subject-verb concord." }, { teaching: [] }, allowlistOptions), true);
});

test("official WASSCE examination-hall rules classify as exam_policy", () => {
  const english = "11111111-1111-4111-8111-111111111111";
  assert.equal(
    classifyTutorQuestion(
      "For Ghana WASSCE school candidates in 2026, what are the official rules about taking mobile phones into the examination hall?",
      english,
    ),
    "exam_policy",
  );
  assert.equal(
    classifyTutorQuestion("What are the official WASSCE rules about mobile phones in the examination hall?", english),
    "exam_policy",
  );
  assert.equal(classifyTutorQuestion("Explain subject and verb agreement with two examples.", english), "learning");
});

test("unsupported examination policy questions stay insufficient without a provider call", async () => {
  assert.equal(classifyTutorQuestion("What is the current WAEC marking policy for essay questions?", mathSubject), "exam_policy");
  const outcome = await answerFromDocuments(
    TUTOR_ANSWER_TEACHING_FIXTURES,
    { ...scope, question: "What is the official marking scheme for the current examination?" },
    createTutorFakeProvider("ok"),
    allowlistOptions,
  );
  assert.ok(outcome.status === "succeeded");
  assert.equal(outcome.providerCalled, false);
  assert.equal(outcome.result.answerMode, "insufficient_evidence");
  assert.equal(outcome.result.insufficientReason, "exam_policy_unavailable");
  assert.equal(
    tutorAnswerNeedsProvider({ ...scope, question: "What is the official marking scheme for the current examination?" }, { teaching: [] }, allowlistOptions),
    false,
  );
  assert.equal(
    tutorAnswerNeedsProvider(
      { ...scope, question: "What is the official marking scheme for the current examination?" },
      { teaching: [] },
      { ...allowlistOptions, allowExternalSearch: true },
    ),
    true,
  );
});

test("unrelated subject questions stay insufficient without a provider call", async () => {
  assert.equal(
    classifyTutorQuestion("Explain photosynthesis Krebs cycle respiration biology molecule details", mathSubject),
    "off_subject",
  );
  const outcome = await answerFromDocuments(
    TUTOR_ANSWER_TEACHING_FIXTURES,
    {
      ...scope,
      subjectId: mathSubject,
      question: "Explain photosynthesis Krebs cycle respiration biology molecule details",
    },
    createTutorFakeProvider("ok"),
    allowlistOptions,
  );
  assert.ok(outcome.status === "succeeded");
  assert.equal(outcome.providerCalled, false);
  assert.equal(outcome.result.insufficientReason, "out_of_subject");
  assert.equal(
    tutorAnswerNeedsProvider(
      { ...scope, question: "Explain photosynthesis Krebs cycle respiration biology molecule details" },
      { teaching: [passageFrom(TUTOR_ANSWER_TEACHING_FIXTURES[0])] },
      allowlistOptions,
    ),
    false,
  );
});

test("draft teaching notes stay out of retrieval and never enter the model context", async () => {
  const draft: TutorKnowledgeDocument = {
    ...TUTOR_ANSWER_TEACHING_FIXTURES[0],
    status: "draft",
    sectionId: "fixture-draft-1",
    bodyText: "SYNTHETIC_TEACHING Draft only. Plants make food using light. DRAFT_SECRET",
  };
  const outcome = await answerFromDocuments(
    [draft],
    { ...scope, question: "plants food light" },
    createTutorFakeProvider("ok"),
    allowlistOptions,
  );
  assert.ok(outcome.status === "succeeded");
  assert.equal(outcome.result.citations.length, 0);
  if (outcome.result.answerMode === "supplementary_explanation") {
    assert.doesNotMatch(outcome.result.answer ?? "", /DRAFT_SECRET/);
  } else {
    assert.equal(outcome.result.insufficientReason, "no_approved_match");
  }
});

test("exam_policy with external search asks for a year before any provider call", async () => {
  const outcome = await answerFromDocuments(
    [],
    { ...scope, question: "What are the official WASSCE rules about mobile phones in the examination hall?" },
    createTutorFakeProvider("ok"),
    {
      ...allowlistOptions,
      allowExternalSearch: true,
      runExternalSearch: async () => ({
        status: "insufficient_evidence",
        reason: "exam_period_unclear",
        provider: null,
        searchCalled: false,
        cacheHit: false,
        diagnostics: {
          cacheHit: false,
          searchCalled: false,
          provider: null,
          hitCount: 0,
          authorityHitCount: 0,
          hosts: [],
          fetch: [],
          assessmentLevel: null,
          rejectReason: "exam_period_unclear",
        },
      }),
    },
  );
  assert.ok(outcome.status === "succeeded");
  assert.equal(outcome.providerCalled, false);
  assert.equal(outcome.result.insufficientReason, "exam_period_unclear");
  assert.equal(outcome.result.answer, null);
  assert.equal(outcome.result.externalCitations.length, 0);
});

test("external search mode is never selected from pipeline options while disabled", async () => {
  const outcome = await answerFromDocuments(
    [],
    { ...scope, question: "Explain subject-verb concord briefly." },
    createTutorFakeProvider("ok"),
    { ...allowlistOptions, externalSearch: { enabled: false, retrievedEvidence: false } },
  );
  assert.ok(outcome.status === "succeeded");
  assert.notEqual(outcome.result.answerMode, "verified_external");
});

test("science subject markers classify in-scope learning questions for science", () => {
  assert.equal(classifyTutorQuestion("Describe aerobic respiration in living cells", scienceSubject), "learning");
});

test("relevance alone does not mark an answer source_supported without claim grounding", () => {
  const passage = passageFrom(TUTOR_ANSWER_TEACHING_FIXTURES[0], 3);
  assert.equal(passagesRelevantToQuestion("plants food light", [passage]), true);
  const invented = assessAnswerClaimSupport(
    "plants food light",
    "Plants make food using light in chloroplasts through the Calvin cycle with rubisco.",
    [passage],
  );
  assert.equal(invented.level, "none");
  assert.equal(
    resolveTutorAnswerMode({
      status: "answered",
      citationCount: 1,
      usedSupplementary: false,
      claimsSupported: false,
    }),
    "insufficient_evidence",
  );
});

function providerWithAnswer(answer: string, citationId = "fixture-teach-1"): TheoryAssessmentProvider {
  return {
    id: "fake",
    model: "fake-tutor-v1",
    async assess({ user }) {
      const input = JSON.parse(user) as { mode?: string; passages?: { id: string }[] };
      const usage = { inputTokens: 20, outputTokens: 40, cachedInputTokens: 0 };
      if (input.mode === "supplementary_explanation") {
        return {
          ok: true,
          usage,
          content: JSON.stringify({
            status: "answered",
            answer: `General SHS explanation for: ${answer.slice(0, 80)}`,
            citationIds: [],
          }),
        };
      }
      const id = input.passages?.[0]?.id ?? citationId;
      return {
        ok: true,
        usage,
        content: JSON.stringify({ status: "answered", answer, citationIds: [id] }),
      };
    },
  };
}

test("same topic keywords without the requested detail are not source_supported", async () => {
  const teaching: TutorKnowledgeDocument = {
    ...TUTOR_ANSWER_TEACHING_FIXTURES[0],
    bodyText: "SYNTHETIC_TEACHING Plants make food using light in their leaves.",
  };
  const prepared = {
    teaching: [passageFrom(teaching, 4)],
    syllabus: [],
    queryTruncated: false,
    teachingOmitted: false,
    reason: null as null,
  };
  assert.equal(passagesRelevantToQuestion("plants food light chloroplast Calvin enzyme", prepared.teaching), true);

  const outcome = await answerFromDocuments(
    [teaching],
    { ...scope, question: "How do plants make food using light in chloroplasts and which enzyme starts the Calvin cycle?" },
    providerWithAnswer(
      "Plants make food using light in chloroplasts. The Calvin cycle starts with rubisco enzyme activity.",
      "fixture-teach-1",
    ),
    options,
    null,
    prepared,
  );
  assert.ok(outcome.status === "succeeded");
  assert.notEqual(outcome.result.answerMode, "source_supported");
  assert.equal(outcome.result.citations.length, 0);
  assert.equal(outcome.result.insufficientReason, "insufficient_passage_support");
});

test("a passage that covers only one part of a multipart question is not source_supported", async () => {
  const teaching: TutorKnowledgeDocument = {
    ...TUTOR_ANSWER_TEACHING_FIXTURES[0],
    bodyText: "SYNTHETIC_TEACHING Plants make food using light in their leaves during daylight.",
  };
  const prepared = {
    teaching: [passageFrom(teaching, 4)],
    syllabus: [],
    queryTruncated: false,
    teachingOmitted: false,
    reason: null as null,
  };
  const question = "How do plants make food using light? Also explain stomatal exchange of carbon dioxide.";
  const assessment = assessAnswerClaimSupport(
    question,
    "Plants make food using light in their leaves during daylight.",
    prepared.teaching,
  );
  assert.equal(assessment.level, "partial");
  assert.ok(assessment.uncoveredQuestionParts.length >= 1);

  const outcome = await answerFromDocuments(
    [teaching],
    { ...scope, question },
    providerWithAnswer("Plants make food using light in their leaves during daylight."),
    allowlistOptions,
    null,
    prepared,
  );
  assert.ok(outcome.status === "succeeded");
  assert.equal(outcome.result.answerMode, "supplementary_explanation");
  assert.equal(outcome.result.citations.length, 0);
  assert.equal(outcome.providerCalled, true);
});

test("query expansion relevance without supporting evidence is not source_supported", async () => {
  const teaching: TutorKnowledgeDocument = {
    ...TUTOR_ANSWER_TEACHING_FIXTURES[0],
    sectionId: "fixture-expand-1",
    bodyText: "SYNTHETIC_TEACHING Green leaves manufacture glucose when sunlight reaches the leaf surface.",
  };
  // High expansion overlap makes the hit relevant, but the answer invents unsupported enzyme detail.
  const prepared = {
    teaching: [passageFrom(teaching, 5)],
    syllabus: [],
    queryTruncated: false,
    teachingOmitted: false,
    reason: null as null,
  };
  assert.equal(passagesRelevantToQuestion("How do green organisms manufacture nourishment from sunshine?", prepared.teaching), true);

  const outcome = await answerFromDocuments(
    [teaching],
    { ...scope, question: "How do green organisms manufacture nourishment from sunshine using rubisco?" },
    providerWithAnswer(
      "Green organisms manufacture nourishment from sunshine using rubisco catalysis inside chloroplasts.",
      "fixture-expand-1",
    ),
    allowlistOptions,
    null,
    prepared,
  );
  assert.ok(outcome.status === "succeeded");
  assert.equal(outcome.result.answerMode, "supplementary_explanation");
  assert.equal(outcome.result.citations.length, 0);
  assert.doesNotMatch(outcome.result.limitations.join(" "), /factual accuracy guaranteed/i);
});

test("conflicting retrieved passages are flagged and not returned as source_supported", async () => {
  const left: TutorKnowledgeDocument = {
    ...TUTOR_ANSWER_TEACHING_FIXTURES[0],
    sectionId: "fixture-conflict-a",
    sourceId: "fixture-source-conflict-a",
    bodyText: "SYNTHETIC_TEACHING Plants make food using light only inside green leaves at noon.",
  };
  const right: TutorKnowledgeDocument = {
    ...TUTOR_ANSWER_TEACHING_FIXTURES[0],
    sectionId: "fixture-conflict-b",
    sourceId: "fixture-source-conflict-b",
    bodyText: "SYNTHETIC_ALT Animals digest starch using enzymes exclusively during night metabolism.",
  };
  const prepared = {
    teaching: [passageFrom(left, 3), passageFrom(right, 3)],
    syllabus: [],
    queryTruncated: false,
    teachingOmitted: false,
    reason: null as null,
  };

  const outcome = await answerFromDocuments(
    [left, right],
    { ...scope, question: "plants food light" },
    {
      id: "fake",
      model: "fake-tutor-v1",
      async assess({ user }) {
        const input = JSON.parse(user) as { passages?: { id: string; text: string }[] };
        const first = input.passages?.[0];
        return {
          ok: true,
          usage: { inputTokens: 12, outputTokens: 20, cachedInputTokens: 0 },
          content: JSON.stringify({
            status: "answered",
            answer: `From the approved note: ${first?.text.slice(0, 160) ?? ""}`,
            citationIds: first ? [first.id] : [],
          }),
        };
      },
    },
    allowlistOptions,
    null,
    prepared,
  );
  assert.ok(outcome.status === "succeeded");
  assert.notEqual(outcome.result.answerMode, "source_supported");
  assert.equal(outcome.result.contentConflictSuspected, true);
  assert.equal(outcome.result.citations.length, 0);
});

test("a fully grounded answer stays source_supported and states the check is not accuracy proof", async () => {
  const outcome = await answerFromDocuments(
    TUTOR_ANSWER_TEACHING_FIXTURES,
    { ...scope, question: "plants food light" },
    createTutorFakeProvider("ok"),
    options,
  );
  assert.ok(outcome.status === "succeeded");
  assert.equal(outcome.result.answerMode, "source_supported");
  assert.ok(outcome.result.limitations.includes(TUTOR_CLAIM_SUPPORT_LIMITATION));
});

test("same-source continuation pages in a weaker retrieval band do not invent a conflict", () => {
  const primary = passageFrom(
    {
      ...TUTOR_ANSWER_TEACHING_FIXTURES[0],
      sectionId: "fixture-same-a",
      bodyText: "SYNTHETIC_TEACHING Concord: subjects joined by either or neither agree with the nearer noun.",
      pageStart: 14,
      pageEnd: 14,
    },
    6,
  );
  const secondary = passageFrom(
    {
      ...TUTOR_ANSWER_TEACHING_FIXTURES[0],
      sectionId: "fixture-same-b",
      bodyText: "SYNTHETIC_TEACHING Reading clubs and library visits help students write better articles over time.",
      pageStart: 21,
      pageEnd: 21,
    },
    2,
  );
  assert.equal(suspectTeachingConflict([primary, secondary]), false);
});

test("near-peak complementary concord pages do not invent a conflict against the peak note", () => {
  const page14 = passageFrom(
    {
      ...TUTOR_ANSWER_TEACHING_FIXTURES[0],
      sectionId: "78567b92-64aa-4b21-96b5-680b017abac7",
      bodyText: CONCORD_LIVE_PAGE_14_BODY,
      pageStart: 14,
      pageEnd: 14,
    },
    4,
    clipPassage(CONCORD_LIVE_PAGE_14_BODY, tutorQueryTokens("Explain concord with either/or and neither/nor.")).text,
  );
  const page15 = passageFrom(
    {
      ...TUTOR_ANSWER_TEACHING_FIXTURES[0],
      sectionId: "4ccf1883-e40a-4f64-971c-f9b6980cc85e",
      bodyText: CONCORD_LIVE_PAGE_15_BODY,
      pageStart: 15,
      pageEnd: 15,
    },
    3,
    clipPassage(CONCORD_LIVE_PAGE_15_BODY, tutorQueryTokens("Explain concord with either/or and neither/nor.")).text,
  );
  const page16 = passageFrom(
    {
      ...TUTOR_ANSWER_TEACHING_FIXTURES[0],
      sectionId: "c204dc81-14a7-495f-a845-570a232157f5",
      bodyText:
        "Original Practice Questions Choose the correct form: Either the boys or the girl ___ coming. Neither the books nor the pen ___ on the table.",
      pageStart: 16,
      pageEnd: 16,
    },
    3,
  );
  assert.equal(suspectTeachingConflict([page14, page15, page16]), false);
});

test("a contradictory passage one point below the peak is still assessed", () => {
  const peak = passageFrom(
    {
      ...TUTOR_ANSWER_TEACHING_FIXTURES[0],
      sectionId: "fixture-peak-claim",
      bodyText: "SYNTHETIC_TEACHING Plants make food using light only inside green leaves at noon.",
      pageStart: 2,
      pageEnd: 2,
    },
    4,
  );
  const nearPeakContradiction = passageFrom(
    {
      ...TUTOR_ANSWER_TEACHING_FIXTURES[0],
      sectionId: "fixture-near-peak-alt",
      bodyText: "SYNTHETIC_ALT Animals digest starch using enzymes exclusively during night metabolism.",
      pageStart: 20,
      pageEnd: 20,
    },
    3,
  );
  assert.equal(suspectTeachingConflict([peak, nearPeakContradiction]), true);
});

test("a contradictory worked example is not exempted merely by a practice label", () => {
  const peak = passageFrom(
    {
      ...TUTOR_ANSWER_TEACHING_FIXTURES[0],
      sectionId: "fixture-peak-rule",
      bodyText: "SYNTHETIC_TEACHING Plants make food using light only inside green leaves at noon.",
      pageStart: 2,
      pageEnd: 2,
    },
    4,
  );
  const labelledContradiction = passageFrom(
    {
      ...TUTOR_ANSWER_TEACHING_FIXTURES[0],
      sectionId: "fixture-practice-contradiction",
      bodyText:
        "Worked Examples Animals digest starch using enzymes exclusively during night metabolism. Practice Questions Choose the correct form.",
      pageStart: 20,
      pageEnd: 20,
    },
    3,
  );
  assert.equal(suspectTeachingConflict([peak, labelledContradiction]), true);
});

test("genuine contradictory passages in the same source are still flagged", () => {
  const left = passageFrom(
    {
      ...TUTOR_ANSWER_TEACHING_FIXTURES[0],
      sectionId: "fixture-same-conflict-a",
      bodyText: "SYNTHETIC_TEACHING Plants make food using light only inside green leaves at noon.",
      pageStart: 2,
      pageEnd: 2,
    },
    4,
  );
  const right = passageFrom(
    {
      ...TUTOR_ANSWER_TEACHING_FIXTURES[0],
      sectionId: "fixture-same-conflict-b",
      bodyText: "SYNTHETIC_ALT Animals digest starch using enzymes exclusively during night metabolism.",
      pageStart: 20,
      pageEnd: 20,
    },
    4,
  );
  assert.equal(suspectTeachingConflict([left, right]), true);
});

test("contradictory adjacent pages in the same revision are flagged from revision bodies", () => {
  const left = passageFrom(
    {
      ...TUTOR_ANSWER_TEACHING_FIXTURES[0],
      sectionId: "fixture-adj-conflict-a",
      bodyText: "SYNTHETIC_TEACHING Plants make food using light only inside green leaves at noon.",
      pageStart: 14,
      pageEnd: 14,
    },
    6,
    "Plants make food using light only inside green leaves.",
  );
  const right = passageFrom(
    {
      ...TUTOR_ANSWER_TEACHING_FIXTURES[0],
      sectionId: "fixture-adj-conflict-b",
      bodyText: "SYNTHETIC_ALT Animals digest starch using enzymes exclusively during night metabolism.",
      pageStart: 15,
      pageEnd: 15,
    },
    6,
    "Sequence of tenses When the reporting verb is in the past, shift the subordinate verb.",
  );
  assert.equal(suspectTeachingConflict([left, right]), true);
});

test("generic single-token overlaps are not relevant enough for source support", () => {
  const weak = passageFrom(
    {
      ...TUTOR_ANSWER_TEACHING_FIXTURES[0],
      sectionId: "fixture-weak-overlap",
      bodyText: "SYNTHETIC_TEACHING Students should explain their answers clearly in class.",
    },
    1,
  );
  assert.equal(passagesRelevantToQuestion("Explain the Krebs cycle in cellular respiration for biology", [weak]), false);
});

test("short content queries stay relevant while generic framing alone does not", () => {
  const note = passageFrom(TUTOR_ANSWER_TEACHING_FIXTURES[0], 2);
  assert.equal(passagesRelevantToQuestion("plants food", [note]), true);
  assert.equal(passagesRelevantToQuestion("plants make food light", [note]), true);
  const genericOnly = passageFrom(
    {
      ...TUTOR_ANSWER_TEACHING_FIXTURES[0],
      sectionId: "fixture-generic-only",
      bodyText: "SYNTHETIC_TEACHING Teachers explain answers briefly for students in class.",
    },
    1,
  );
  assert.equal(passagesRelevantToQuestion("Explain the Krebs cycle in cellular respiration for biology", [genericOnly]), false);
});

test("compatible adjacent excerpts do not conflict when revision bodies are related", () => {
  const queryTokens = tutorQueryTokens(CONCORD_LIVE_QUESTION);
  const clippedLeft = clipPassage(CONCORD_LIVE_PAGE_14_BODY, queryTokens).text;
  const clippedRight = clipPassage(CONCORD_LIVE_PAGE_15_BODY, queryTokens).text;
  const left = passageFrom(
    {
      ...TUTOR_ANSWER_TEACHING_FIXTURES[0],
      sectionId: "78567b92-64aa-4b21-96b5-680b017abac7",
      bodyText: CONCORD_LIVE_PAGE_14_BODY,
      pageStart: 14,
      pageEnd: 14,
    },
    6,
    clippedLeft,
  );
  const right = passageFrom(
    {
      ...TUTOR_ANSWER_TEACHING_FIXTURES[0],
      sectionId: "4ccf1883-e40a-4f64-971c-f9b6980cc85e",
      bodyText: CONCORD_LIVE_PAGE_15_BODY,
      pageStart: 15,
      pageEnd: 15,
    },
    6,
    clippedRight,
  );
  assert.match(clippedLeft, /nearer subject/i);
  assert.equal(suspectTeachingConflict([left, right]), false);
  // Divergent clipped windows alone (no revision bodies) can still look contradictory.
  assert.equal(
    suspectTeachingConflict([
      { ...left, supportText: undefined, text: clippedLeft },
      {
        ...right,
        supportText: undefined,
        text: "Sequence of tenses When the reporting verb is in the past, a subordinate verb is often shifted back in time.",
      },
    ]),
    true,
  );
});

test("observed concord paraphrase stays claim-supported against the prompt excerpt", () => {
  const clipped = clipPassage(CONCORD_LIVE_PAGE_14_BODY, tutorQueryTokens(CONCORD_LIVE_QUESTION)).text;
  const passage = passageFrom(
    {
      ...TUTOR_ANSWER_TEACHING_FIXTURES[0],
      sectionId: "78567b92-64aa-4b21-96b5-680b017abac7",
      resourceKind: "teaching_explanation",
      bodyText: CONCORD_LIVE_PAGE_14_BODY,
      pageStart: 14,
      pageEnd: 14,
    },
    6,
    clipped,
  );
  assert.match(passage.text, /either/i);
  assert.match(passage.text, /nearer subject/i);
  const assessment = assessAnswerClaimSupport(CONCORD_LIVE_QUESTION, CONCORD_LIVE_ANSWER, [passage]);
  assert.equal(assessment.level, "full");
  assert.deepEqual(assessment.unsupportedAnswerTokens, []);
});

test("claim support ignores wording that exists only outside the prompt excerpt", () => {
  const clipped =
    "Subjects joined by either or neither agree with the nearer subject. Either the teacher or the students are responsible.";
  const hiddenTail =
    `${clipped} ${"padding ".repeat(40)} UNIQUE_SECRET_GROUNDING_TOKEN appears only in the unclipped tail.`;
  const passage = passageFrom(
    {
      ...TUTOR_ANSWER_TEACHING_FIXTURES[0],
      sectionId: "fixture-hidden-tail",
      bodyText: hiddenTail,
      pageStart: 14,
      pageEnd: 14,
    },
    6,
    clipped,
  );
  const assessment = assessAnswerClaimSupport(
    "How does either or neither concord work?",
    "The verb agrees with the nearer subject. UNIQUE_SECRET_GROUNDING_TOKEN is required.",
    [passage],
  );
  assert.notEqual(assessment.level, "full");
  assert.ok(assessment.unsupportedAnswerTokens.some((token) => token.includes("secret")));
});

test("original concord question retrieves the nearer-subject rule without a permission path", async () => {
  const queryTokens = tutorQueryTokens(CONCORD_LIVE_QUESTION);
  const teaching = [
    passageFrom(
      {
        ...TUTOR_ANSWER_TEACHING_FIXTURES[0],
        sectionId: "78567b92-64aa-4b21-96b5-680b017abac7",
        bodyText: CONCORD_LIVE_PAGE_14_BODY,
        pageStart: 14,
        pageEnd: 14,
      },
      6,
      clipPassage(CONCORD_LIVE_PAGE_14_BODY, queryTokens).text,
    ),
    passageFrom(
      {
        ...TUTOR_ANSWER_TEACHING_FIXTURES[0],
        sectionId: "4ccf1883-e40a-4f64-971c-f9b6980cc85e",
        bodyText: CONCORD_LIVE_PAGE_15_BODY,
        pageStart: 15,
        pageEnd: 15,
      },
      6,
      clipPassage(CONCORD_LIVE_PAGE_15_BODY, queryTokens).text,
    ),
  ];
  assert.match(teaching[0].text, /nearer subject/i);
  assert.match(teaching[0].text, /either/i);
  assert.equal(suspectTeachingConflict(teaching), false);
  const prepared = {
    teaching,
    syllabus: [],
    queryTruncated: false,
    teachingOmitted: false,
    reason: null as null,
  };

  const outcome = await answerFromDocuments(
    TUTOR_ANSWER_TEACHING_FIXTURES,
    { ...scope, subjectId: TUTOR_ANSWER_TEACHING_FIXTURES[0].subjectId, question: CONCORD_LIVE_QUESTION },
    {
      id: "fake",
      model: "fake-tutor-v1",
      async assess() {
        return {
          ok: true,
          usage: { inputTokens: 20, outputTokens: 40, cachedInputTokens: 0 },
          content: JSON.stringify({
            status: "answered",
            answer: CONCORD_LIVE_ANSWER,
            citationIds: [teaching[0].sectionId],
          }),
        };
      },
    },
    options,
    null,
    prepared,
  );
  assert.ok(outcome.status === "succeeded");
  assert.equal(outcome.result.answerMode, "source_supported");
  assert.equal(outcome.result.citations.length, 1);
  assert.equal(outcome.result.citations[0]?.sectionId, teaching[0].sectionId);
  assert.match(outcome.result.citations[0]?.excerpt ?? "", /nearer subject/i);
  assert.equal(outcome.result.contentConflictSuspected, false);
});

test("books/pen concord answer keeps citations when both supporting excerpts are cited", async () => {
  const queryTokens = tutorQueryTokens(CONCORD_FRESH_QUESTION);
  const page14 = passageFrom(
    {
      ...TUTOR_ANSWER_TEACHING_FIXTURES[0],
      sectionId: "78567b92-64aa-4b21-96b5-680b017abac7",
      bodyText: CONCORD_LIVE_PAGE_14_BODY,
      pageStart: 14,
      pageEnd: 14,
    },
    8,
    clipPassage(CONCORD_LIVE_PAGE_14_BODY, queryTokens).text,
  );
  const page15 = passageFrom(
    {
      ...TUTOR_ANSWER_TEACHING_FIXTURES[0],
      sectionId: "4ccf1883-e40a-4f64-971c-f9b6980cc85e",
      bodyText: CONCORD_LIVE_PAGE_15_BODY,
      pageStart: 15,
      pageEnd: 15,
    },
    7,
    clipPassage(CONCORD_LIVE_PAGE_15_BODY, queryTokens).text,
  );
  assert.match(page15.text, /books/i);
  assert.equal(suspectTeachingConflict([page14, page15]), false);
  assert.equal(assessAnswerClaimSupport(CONCORD_FRESH_QUESTION, CONCORD_LIVE_BOOKS_ANSWER, [page14]).level, "none");
  assert.equal(
    assessAnswerClaimSupport(CONCORD_FRESH_QUESTION, CONCORD_LIVE_BOOKS_ANSWER, [page14, page15]).level,
    "full",
  );

  const demoted = await answerFromDocuments(
    TUTOR_ANSWER_TEACHING_FIXTURES,
    { ...scope, subjectId: TUTOR_ANSWER_TEACHING_FIXTURES[0].subjectId, question: CONCORD_FRESH_QUESTION },
    {
      id: "fake",
      model: "fake-tutor-v1",
      async assess() {
        return {
          ok: true,
          usage: { inputTokens: 20, outputTokens: 40, cachedInputTokens: 0 },
          content: JSON.stringify({
            status: "answered",
            answer: CONCORD_LIVE_BOOKS_ANSWER,
            citationIds: [page14.sectionId],
          }),
        };
      },
    },
    allowlistOptions,
    null,
    { teaching: [page14, page15], syllabus: [], queryTruncated: false, teachingOmitted: false, reason: null },
  );
  assert.ok(demoted.status === "succeeded");
  assert.equal(demoted.result.answerMode, "supplementary_explanation");
  assert.equal(demoted.result.citations.length, 0);

  const grounded = await answerFromDocuments(
    TUTOR_ANSWER_TEACHING_FIXTURES,
    { ...scope, subjectId: TUTOR_ANSWER_TEACHING_FIXTURES[0].subjectId, question: CONCORD_FRESH_QUESTION },
    {
      id: "fake",
      model: "fake-tutor-v1",
      async assess() {
        return {
          ok: true,
          usage: { inputTokens: 20, outputTokens: 40, cachedInputTokens: 0 },
          content: JSON.stringify({
            status: "answered",
            answer: CONCORD_LIVE_BOOKS_ANSWER,
            citationIds: [page14.sectionId, page15.sectionId],
          }),
        };
      },
    },
    options,
    null,
    { teaching: [page14, page15], syllabus: [], queryTruncated: false, teachingOmitted: false, reason: null },
  );
  assert.ok(grounded.status === "succeeded");
  assert.equal(grounded.result.answerMode, "source_supported");
  assert.equal(grounded.result.citations.length, 2);
  assert.equal(grounded.result.contentConflictSuspected, false);
});

test("either/or questions stay a single claim part (slash compounds do not invent uncovered parts)", () => {
  const parts = splitTutorQuestionParts(CONCORD_MANUAL_EXAMPLE_QUESTION);
  assert.equal(parts.length, 1);
  assert.equal(parts[0], CONCORD_MANUAL_EXAMPLE_QUESTION);
});

test("unvalidated approved-manual attribution is stripped for demoted answers", () => {
  const scrubbed = stripUnvalidatedApprovedSourceAttribution(CONCORD_MANUAL_EXAMPLE_ANSWER);
  assert.doesNotMatch(scrubbed, /\bmanual\b/i);
  assert.match(scrubbed, /Neither the books nor the pen is on the table/i);
  assert.match(scrubbed, /nearer subject/i);
});

test("manual-example ask keeps source_supported when the answer is passage-backed without invented attribution", async () => {
  const queryTokens = tutorQueryTokens(CONCORD_MANUAL_EXAMPLE_QUESTION);
  const page14 = passageFrom(
    {
      ...TUTOR_ANSWER_TEACHING_FIXTURES[0],
      sectionId: "78567b92-64aa-4b21-96b5-680b017abac7",
      bodyText: CONCORD_LIVE_PAGE_14_BODY,
      pageStart: 14,
      pageEnd: 14,
    },
    8,
    clipPassage(CONCORD_LIVE_PAGE_14_BODY, queryTokens).text,
  );
  const page15 = passageFrom(
    {
      ...TUTOR_ANSWER_TEACHING_FIXTURES[0],
      sectionId: "4ccf1883-e40a-4f64-971c-f9b6980cc85e",
      bodyText: CONCORD_LIVE_PAGE_15_BODY,
      pageStart: 15,
      pageEnd: 15,
    },
    7,
    clipPassage(CONCORD_LIVE_PAGE_15_BODY, queryTokens).text,
  );
  assert.equal(
    assessAnswerClaimSupport(CONCORD_MANUAL_EXAMPLE_QUESTION, CONCORD_LIVE_BOOKS_ANSWER, [page14, page15]).level,
    "full",
  );

  const grounded = await answerFromDocuments(
    TUTOR_ANSWER_TEACHING_FIXTURES,
    {
      ...scope,
      subjectId: TUTOR_ANSWER_TEACHING_FIXTURES[0].subjectId,
      question: CONCORD_MANUAL_EXAMPLE_QUESTION,
    },
    {
      id: "fake",
      model: "fake-tutor-v1",
      async assess() {
        return {
          ok: true,
          usage: { inputTokens: 20, outputTokens: 40, cachedInputTokens: 0 },
          content: JSON.stringify({
            status: "answered",
            answer: CONCORD_LIVE_BOOKS_ANSWER,
            citationIds: [page14.sectionId, page15.sectionId],
          }),
        };
      },
    },
    options,
    null,
    { teaching: [page14, page15], syllabus: [], queryTruncated: false, teachingOmitted: false, reason: null },
  );
  assert.ok(grounded.status === "succeeded");
  assert.equal(grounded.result.answerMode, "source_supported");
  assert.equal(grounded.result.citations.length, 2);
});

test("observed manual-attribution answer demotes without claiming approved-manual support", async () => {
  const queryTokens = tutorQueryTokens(CONCORD_MANUAL_EXAMPLE_QUESTION);
  const page14 = passageFrom(
    {
      ...TUTOR_ANSWER_TEACHING_FIXTURES[0],
      sectionId: "78567b92-64aa-4b21-96b5-680b017abac7",
      bodyText: CONCORD_LIVE_PAGE_14_BODY,
      pageStart: 14,
      pageEnd: 14,
    },
    8,
    clipPassage(CONCORD_LIVE_PAGE_14_BODY, queryTokens).text,
  );
  const page15 = passageFrom(
    {
      ...TUTOR_ANSWER_TEACHING_FIXTURES[0],
      sectionId: "4ccf1883-e40a-4f64-971c-f9b6980cc85e",
      bodyText: CONCORD_LIVE_PAGE_15_BODY,
      pageStart: 15,
      pageEnd: 15,
    },
    7,
    clipPassage(CONCORD_LIVE_PAGE_15_BODY, queryTokens).text,
  );

  const claim = assessAnswerClaimSupport(CONCORD_MANUAL_EXAMPLE_QUESTION, CONCORD_MANUAL_EXAMPLE_ANSWER, [
    page14,
    page15,
  ]);
  assert.notEqual(claim.level, "full");
  assert.ok(claim.unsupportedAnswerTokens.includes("manual"));

  const diagnostics = buildTutorGroundingDiagnostics({
    modelCitationCount: 2,
    validatedCitationCount: 2,
    claimSupport: claim,
    conflict: false,
    demoted: true,
  });
  assert.equal(diagnostics.demotionReason, "claim_none");
  assert.equal(diagnostics.claimLevel, "none");
  assert.ok(diagnostics.unsupportedTokenSample.includes("manual"));

  const demoted = await answerFromDocuments(
    TUTOR_ANSWER_TEACHING_FIXTURES,
    {
      ...scope,
      subjectId: TUTOR_ANSWER_TEACHING_FIXTURES[0].subjectId,
      question: CONCORD_MANUAL_EXAMPLE_QUESTION,
    },
    {
      id: "fake",
      model: "fake-tutor-v1",
      async assess() {
        return {
          ok: true,
          usage: { inputTokens: 20, outputTokens: 40, cachedInputTokens: 0 },
          content: JSON.stringify({
            status: "answered",
            answer: CONCORD_MANUAL_EXAMPLE_ANSWER,
            citationIds: [page14.sectionId, page15.sectionId],
          }),
        };
      },
    },
    allowlistOptions,
    null,
    { teaching: [page14, page15], syllabus: [], queryTruncated: false, teachingOmitted: false, reason: null },
  );
  assert.ok(demoted.status === "succeeded");
  assert.equal(demoted.result.answerMode, "supplementary_explanation");
  assert.equal(demoted.result.citations.length, 0);
  assert.ok(demoted.result.answer);
  assert.doesNotMatch(demoted.result.answer, /\bmanual\b/i);
  assert.match(demoted.result.answer, /Neither the books nor the pen is on the table/i);
});
