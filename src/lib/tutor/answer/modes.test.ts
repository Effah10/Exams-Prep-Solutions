import assert from "node:assert/strict";
import { test } from "node:test";

import type { TutorKnowledgeDocument, TutorPassage } from "../knowledge/types.ts";
import { TUTOR_ANSWER_FIXTURE_SUBJECT, TUTOR_ANSWER_TEACHING_FIXTURES } from "./fixtures.ts";
import type { TheoryAssessmentProvider } from "../../ai/theory-assessment/types.ts";
import {
  assessAnswerClaimSupport,
  canReturnVerifiedExternal,
  classifyTutorQuestion,
  passagesRelevantToQuestion,
  resolveTutorAnswerMode,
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

function passageFrom(document: TutorKnowledgeDocument, overlap = 1): TutorPassage {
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
    text: document.bodyText.slice(0, 700),
    truncated: document.bodyText.length > 700,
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
    bodyText: "SYNTHETIC_TEACHING Plants make food using light only inside green leaves at noon.",
  };
  const right: TutorKnowledgeDocument = {
    ...TUTOR_ANSWER_TEACHING_FIXTURES[0],
    sectionId: "fixture-conflict-b",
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
