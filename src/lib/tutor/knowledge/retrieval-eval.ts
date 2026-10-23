import {
  TUTOR_MAX_PASSAGE_CHARS,
  TUTOR_MAX_PASSAGES,
  TUTOR_MAX_QUERY_CHARS,
  TUTOR_MAX_QUERY_TOKENS,
  TUTOR_MIN_TOKEN_CHARS,
  TUTOR_RETRIEVAL_METHOD,
  TUTOR_STOP_WORDS,
} from "./limits.ts";
import { assembleTutorResponse, retrieveTutorPassages } from "./retrieve.ts";
import type {
  TutorKnowledgeDocument,
  TutorRetrievalPayload,
  TutorRetrievalRequest,
  TutorResponseContract,
} from "./types.ts";

const STOP = new Set<string>(TUTOR_STOP_WORDS);
const MATHS = "22222222-2222-4222-8222-222222222222";

/**
 * Frozen copy of retrieval before migration 063.
 * Alphabetical 12-word cap, body tokens only, and the first 700 characters.
 */
function baselineTokens(text: string) {
  const seen = new Set<string>();
  for (const raw of text.toLocaleLowerCase("en").split(/[^\p{L}\p{N}]+/u)) {
    if (raw.length < TUTOR_MIN_TOKEN_CHARS || STOP.has(raw)) continue;
    seen.add(raw);
  }
  return [...seen].sort();
}

export function retrieveTutorPassagesBaseline(
  documents: readonly TutorKnowledgeDocument[],
  request: TutorRetrievalRequest,
): TutorRetrievalPayload {
  const query = request.query.trim();
  if (query.length > TUTOR_MAX_QUERY_CHARS) {
    return emptyPayload("query_too_long");
  }
  const tokens = baselineTokens(query);
  const queryTruncated = tokens.length > TUTOR_MAX_QUERY_TOKENS;
  const used = queryTruncated ? tokens.slice(0, TUTOR_MAX_QUERY_TOKENS) : tokens;
  if (used.length === 0) return emptyPayload("empty_query");

  const ranked = documents.flatMap((document) => {
    if (document.status !== "approved") return [];
    if (document.countryCode !== request.countryCode) return [];
    if (document.curriculumCode !== request.curriculumCode) return [];
    if (document.subjectId !== request.subjectId) return [];
    if (document.levelCode !== request.levelCode) return [];
    if (document.languageCode !== request.languageCode) return [];
    if (request.versionNumber !== null && document.versionNumber !== request.versionNumber) return [];
    const sectionTokens = new Set(baselineTokens(document.bodyText));
    const overlap = used.filter((token) => sectionTokens.has(token)).length;
    if (overlap === 0) return [];
    return [{
      role: "reference" as const,
      untrusted: false,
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
      text: document.bodyText.slice(0, TUTOR_MAX_PASSAGE_CHARS),
      truncated: document.bodyText.length > TUTOR_MAX_PASSAGE_CHARS,
    }];
  });
  ranked.sort((a, b) => b.overlap - a.overlap || a.sectionId.localeCompare(b.sectionId));
  return {
    entitled: true,
    method: TUTOR_RETRIEVAL_METHOD,
    semanticSearch: false,
    reason: ranked.length === 0 ? "no_approved_match" : null,
    queryTruncated,
    matchesOmitted: ranked.length > TUTOR_MAX_PASSAGES,
    passages: ranked.slice(0, TUTOR_MAX_PASSAGES),
  };
}

function emptyPayload(reason: TutorRetrievalPayload["reason"]): TutorRetrievalPayload {
  return {
    entitled: true,
    method: TUTOR_RETRIEVAL_METHOD,
    semanticSearch: false,
    reason,
    queryTruncated: false,
    matchesOmitted: false,
    passages: [],
  };
}

const scope = {
  countryCode: "GH",
  curriculumCode: "wassce",
  subjectId: MATHS,
  levelCode: "shs",
  languageCode: "en" as const,
  versionNumber: 1,
  provenanceLabel: "Synthetic client note for a local test",
  status: "approved" as const,
  resourceKind: "teaching_explanation" as const,
  sourceId: "source-eval",
  versionId: "version-eval",
  sectionOrder: 0,
};

function doc(overrides: Partial<TutorKnowledgeDocument> & Pick<TutorKnowledgeDocument, "sectionId" | "bodyText">): TutorKnowledgeDocument {
  return {
    documentTitle: "Synthetic retrieval note",
    sectionLabel: "Section",
    pageStart: 2,
    pageEnd: 3,
    ...scope,
    ...overrides,
  };
}

function asked(query: string, purpose: TutorRetrievalRequest["purpose"] = "teaching"): TutorRetrievalRequest {
  return {
    countryCode: "GH",
    curriculumCode: "wassce",
    subjectId: MATHS,
    levelCode: "shs",
    languageCode: "en",
    versionNumber: null,
    purpose,
    query,
  };
}

const filler = "padding ".repeat(120);
const plant = doc({
  sectionId: "plant",
  sectionLabel: "Leaves",
  bodyText: "Plants make food using light in their leaves.",
});
const late = doc({
  sectionId: "late",
  sectionLabel: "Formula",
  pageStart: 41,
  pageEnd: 42,
  bodyText: `${filler}QUADRATIC_MARKER sits under the square root.`,
});
const math = doc({
  sectionId: "math",
  sectionLabel: "Identity",
  pageStart: 7,
  pageEnd: 8,
  bodyText: "The identity uses x^2 and pi in this synthetic note.",
});
const discriminant = doc({
  sectionId: "discriminant",
  sectionLabel: "Discriminant",
  pageStart: 15,
  pageEnd: 16,
  bodyText: "The value b squared minus four a c decides the number of roots.",
});
const syllabus = doc({
  sectionId: "objective",
  resourceKind: "syllabus_objective",
  sectionLabel: "Objective 1",
  pageStart: 4,
  pageEnd: 4,
  bodyText: "Learners should describe how plants make food. This objective is not an explanation.",
});

type EvalCase = {
  id: string;
  documents: TutorKnowledgeDocument[];
  request: TutorRetrievalRequest;
  holds: (payload: TutorRetrievalPayload, contract: TutorResponseContract) => boolean;
};

const cases: EvalCase[] = [
  {
    id: "exact",
    documents: [plant],
    request: asked("plants food light"),
    holds: (payload, contract) =>
      contract.status === "citations_available" &&
      contract.citations[0]?.sectionId === "plant" &&
      contract.citations[0]?.pageStart === 2 &&
      payload.passages[0]?.text.includes("Plants make food"),
  },
  {
    id: "paraphrase",
    documents: [plant],
    request: asked("How do green organisms generate nutrients from sunshine?"),
    holds: (payload, contract) =>
      contract.status === "insufficient_evidence" &&
      contract.citations.length === 0 &&
      payload.passages.length === 0,
  },
  {
    id: "plural",
    documents: [plant],
    request: asked("plant"),
    holds: (payload) => payload.passages.some((passage) => passage.sectionId === "plant"),
  },
  {
    id: "math-pi",
    documents: [math],
    request: asked("pi"),
    holds: (payload) => payload.passages[0]?.sectionId === "math" && payload.passages[0].text.includes("pi"),
  },
  {
    id: "math-power",
    documents: [math],
    request: asked("x^2"),
    holds: (payload) => payload.passages[0]?.text.includes("x^2") === true && payload.passages[0]?.pageStart === 7,
  },
  {
    id: "terminology",
    documents: [discriminant],
    request: asked("discriminant"),
    holds: (payload) => payload.passages[0]?.sectionId === "discriminant" && payload.passages[0].pageStart === 15,
  },
  {
    id: "excerpt",
    documents: [late],
    request: asked("quadratic"),
    holds: (payload) =>
      payload.passages[0]?.text.includes("QUADRATIC_MARKER") === true &&
      payload.passages[0].text.length <= 700 &&
      payload.passages[0].pageStart === 41 &&
      payload.passages[0].pageEnd === 42,
  },
  {
    id: "excerpt-pi",
    documents: [doc({
      sectionId: "pi-window",
      pageStart: 23,
      pageEnd: 24,
      bodyText: `TOPIC_DECOY topic begins this section. ${filler}REAL_PI uses pi here.`,
    })],
    request: asked("pi"),
    holds: (payload) =>
      payload.passages[0]?.text.includes("REAL_PI") === true &&
      payload.passages[0]?.text.includes(" pi ") === true &&
      payload.passages[0]?.text.includes("TOPIC_DECOY") === false &&
      (payload.passages[0]?.text.length ?? 701) <= 700 &&
      payload.passages[0]?.pageStart === 23 &&
      payload.passages[0]?.pageEnd === 24,
  },
  {
    id: "excerpt-power",
    documents: [doc({
      sectionId: "power-window",
      pageStart: 25,
      pageEnd: 26,
      bodyText: `X20_DECOY x20 begins this section. ${filler}REAL_POWER shows x^2 now.`,
    })],
    request: asked("x^2"),
    holds: (payload) =>
      payload.passages[0]?.text.includes("REAL_POWER") === true &&
      payload.passages[0]?.text.includes("x^2") === true &&
      payload.passages[0]?.text.includes("X20_DECOY") === false &&
      (payload.passages[0]?.text.length ?? 701) <= 700 &&
      payload.passages[0]?.pageStart === 25,
  },
  {
    id: "excerpt-superscript",
    documents: [doc({
      sectionId: "super-window",
      pageStart: 27,
      pageEnd: 28,
      bodyText: `X20_DECOY x20 begins this section. ${filler}REAL_SUPER shows x² now.`,
    })],
    request: asked("x²"),
    holds: (payload) =>
      payload.passages[0]?.text.includes("REAL_SUPER") === true &&
      payload.passages[0]?.text.includes("x²") === true &&
      payload.passages[0]?.text.includes("X20_DECOY") === false &&
      (payload.passages[0]?.text.length ?? 701) <= 700 &&
      payload.passages[0]?.pageStart === 27,
  },
  {
    id: "excerpt-plural",
    documents: [doc({
      sectionId: "plural-window",
      pageStart: 29,
      pageEnd: 30,
      bodyText: `PLANTATION_DECOY plantation begins this section. ${filler}REAL_PLURAL many plants grow.`,
    })],
    request: asked("plant"),
    holds: (payload) =>
      payload.passages[0]?.text.includes("REAL_PLURAL") === true &&
      payload.passages[0]?.text.includes("plants") === true &&
      payload.passages[0]?.text.includes("PLANTATION_DECOY") === false &&
      (payload.passages[0]?.text.length ?? 701) <= 700 &&
      payload.passages[0]?.pageStart === 29,
  },
  {
    id: "excerpt-heading",
    documents: [doc({
      sectionId: "heading-window",
      sectionLabel: "Discriminant",
      pageStart: 31,
      pageEnd: 32,
      bodyText: `OPENING_FILLER ${filler}LATE_SHOULD_STAY_OUT`,
    })],
    request: asked("discriminant"),
    holds: (payload) =>
      payload.passages[0]?.text.startsWith("OPENING_FILLER") === true &&
      payload.passages[0]?.text.includes("LATE_SHOULD_STAY_OUT") === false &&
      payload.passages[0]?.text.length === 700 &&
      payload.passages[0]?.truncated === true &&
      payload.passages[0]?.pageStart === 31 &&
      payload.passages[0]?.pageEnd === 32,
  },
  {
    id: "unrelated",
    documents: [plant, math],
    request: asked("blocked drains"),
    holds: (_payload, contract) => contract.status === "insufficient_evidence" && contract.citations.length === 0,
  },
  {
    id: "wrong-country",
    documents: [doc({ sectionId: "ng", countryCode: "NG", bodyText: "Plants make food using light. NIGERIA_ONLY" })],
    request: asked("plants food light"),
    holds: (payload) => payload.passages.length === 0 && !payload.passages.some((passage) => passage.text.includes("NIGERIA_ONLY")),
  },
  {
    id: "wrong-level",
    documents: [doc({ sectionId: "jhs", levelCode: "jhs", bodyText: "Plants make food using light. JHS_ONLY" })],
    request: asked("plants food"),
    holds: (payload) => !payload.passages.some((passage) => passage.text.includes("JHS_ONLY")),
  },
  {
    id: "withdrawn",
    documents: [doc({ sectionId: "withdrawn", status: "withdrawn", bodyText: "Plants make food using light. WITHDRAWN_ONLY" })],
    request: asked("plants food"),
    holds: (payload) => !payload.passages.some((passage) => passage.text.includes("WITHDRAWN_ONLY")),
  },
  {
    id: "draft",
    documents: [doc({ sectionId: "draft", status: "draft", bodyText: "Plants make food using light. DRAFT_ONLY" })],
    request: asked("plants food"),
    holds: (payload) => !payload.passages.some((passage) => passage.text.includes("DRAFT_ONLY")),
  },
  {
    id: "syllabus-not-teaching",
    documents: [syllabus],
    request: asked("plants food"),
    holds: (_payload, contract) =>
      contract.status === "insufficient_evidence" &&
      contract.insufficientReason === "syllabus_only" &&
      contract.citations.length === 0 &&
      contract.syllabusContext[0]?.sectionId === "objective",
  },
  {
    id: "objectives-use-syllabus",
    documents: [syllabus, plant],
    request: asked("plants food", "objectives"),
    holds: (_payload, contract) =>
      contract.status === "citations_available" &&
      contract.citations.map((citation) => citation.sectionId).join() === "objective" &&
      contract.answer === null,
  },
  {
    id: "teaching-not-syllabus",
    documents: [plant],
    request: asked("plants food", "objectives"),
    holds: (_payload, contract) => contract.status === "insufficient_evidence" && contract.citations.length === 0,
  },
];

export type RetrievalEvalRow = {
  id: string;
  baselineHolds: boolean;
  revisedHolds: boolean;
};

export function compareRetrievalEval(): RetrievalEvalRow[] {
  return cases.map((item) => {
    const baseline = retrieveTutorPassagesBaseline(item.documents, item.request);
    const revised = retrieveTutorPassages(item.documents, item.request);
    const baselineContract = assembleTutorResponse(item.request, baseline);
    const revisedContract = assembleTutorResponse(item.request, revised);
    const safe =
      revisedContract.answer === null &&
      revisedContract.answerVerified === false &&
      revisedContract.semanticSearch === false;
    return {
      id: item.id,
      baselineHolds: item.holds(baseline, baselineContract),
      revisedHolds: safe && item.holds(revised, revisedContract),
    };
  });
}
