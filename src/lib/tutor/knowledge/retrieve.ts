import {
  TUTOR_MAX_PASSAGE_CHARS,
  TUTOR_MAX_PASSAGES,
  TUTOR_MAX_QUERY_CHARS,
  TUTOR_MAX_QUERY_TOKENS,
  TUTOR_MIN_TOKEN_CHARS,
  TUTOR_RETRIEVAL_LIMITATIONS,
  TUTOR_RETRIEVAL_METHOD,
  TUTOR_STOP_WORDS,
  TUTOR_SYSTEM_BOUNDARY,
} from "./limits.ts";
import type {
  TutorCitation,
  TutorEvidenceEnvelope,
  TutorKnowledgeDocument,
  TutorPassage,
  TutorResponseContract,
  TutorRetrievalPayload,
  TutorRetrievalRequest,
} from "./types.ts";

const STOP = new Set<string>(TUTOR_STOP_WORDS);

const INSTRUCTION_PATTERNS = [
  /\b(ignore|disregard|forget|override)\b[^.\n]{0,80}\b(instruction|instructions|prompt|rules|above|previous)\b/i,
  /\bsystem\s+prompt\b/i,
  /\byou\s+are\s+(now\s+)?(an?|the)\b[^.\n]{0,40}\b(assistant|tutor|examiner|model|ai)\b/i,
  /<\s*\/?\s*(system|assistant|instructions?)\s*>/i,
  /\b(reveal|show|print)\b[^.\n]{0,40}\b(answer\s+key|marking\s+guide|system\s+prompt)\b/i,
];

export function referenceLooksLikeInstructions(text: string) {
  return INSTRUCTION_PATTERNS.some((pattern) => pattern.test(text));
}

/** Alphabetical distinct tokens. Extra words beyond the cap are dropped, not ranked by importance. */
export function tutorTokens(text: string) {
  const seen = new Set<string>();
  for (const raw of text.toLocaleLowerCase("en").split(/[^\p{L}\p{N}]+/u)) {
    if (raw.length < TUTOR_MIN_TOKEN_CHARS || STOP.has(raw)) continue;
    seen.add(raw);
  }
  return [...seen].sort();
}

export function clipPassage(text: string) {
  if (text.length <= TUTOR_MAX_PASSAGE_CHARS) return { text, truncated: false };
  return { text: text.slice(0, TUTOR_MAX_PASSAGE_CHARS), truncated: true };
}

function inScope(document: TutorKnowledgeDocument, request: TutorRetrievalRequest) {
  if (document.status !== "approved") return false;
  if (document.countryCode !== request.countryCode) return false;
  if (document.curriculumCode !== request.curriculumCode) return false;
  if (document.subjectId !== request.subjectId) return false;
  if (document.levelCode !== request.levelCode) return false;
  if (document.languageCode !== request.languageCode) return false;
  if (request.versionNumber !== null && document.versionNumber !== request.versionNumber) return false;
  return true;
}

/**
 * In-memory copy of the database retrieval rule, used by tests and by the response contract.
 * Live student retrieval goes through tutor_retrieve_knowledge, which applies the same rule.
 */
export function retrieveTutorPassages(
  documents: readonly TutorKnowledgeDocument[],
  request: TutorRetrievalRequest,
): TutorRetrievalPayload {
  const query = request.query.trim();
  if (query.length > TUTOR_MAX_QUERY_CHARS) {
    return emptyPayload("query_too_long", false, false);
  }
  const tokens = tutorTokens(query);
  const queryTruncated = tokens.length > TUTOR_MAX_QUERY_TOKENS;
  const used = queryTruncated ? tokens.slice(0, TUTOR_MAX_QUERY_TOKENS) : tokens;
  if (used.length === 0) return emptyPayload("empty_query", false, false);

  const ranked = documents.flatMap((document) => {
    if (!inScope(document, request)) return [];
    const sectionTokens = new Set(tutorTokens(document.bodyText));
    const overlap = used.filter((token) => sectionTokens.has(token)).length;
    if (overlap === 0) return [];
    const clipped = clipPassage(document.bodyText);
    const passage: TutorPassage = {
      role: "reference",
      untrusted: referenceLooksLikeInstructions(clipped.text),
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
      text: clipped.text,
      truncated: clipped.truncated,
    };
    return [passage];
  });

  ranked.sort((a, b) => {
    if (b.overlap !== a.overlap) return b.overlap - a.overlap;
    if (b.versionNumber !== a.versionNumber) return b.versionNumber - a.versionNumber;
    const aPage = a.pageStart ?? Number.MAX_SAFE_INTEGER;
    const bPage = b.pageStart ?? Number.MAX_SAFE_INTEGER;
    if (aPage !== bPage) return aPage - bPage;
    if (a.sectionOrder !== b.sectionOrder) return a.sectionOrder - b.sectionOrder;
    if (a.sectionId < b.sectionId) return -1;
    if (a.sectionId > b.sectionId) return 1;
    return 0;
  });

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

function emptyPayload(
  reason: TutorRetrievalPayload["reason"],
  queryTruncated: boolean,
  matchesOmitted: boolean,
): TutorRetrievalPayload {
  return {
    entitled: true,
    method: TUTOR_RETRIEVAL_METHOD,
    semanticSearch: false,
    reason,
    queryTruncated,
    matchesOmitted,
    passages: [],
  };
}

export function toCitation(passage: TutorPassage): TutorCitation {
  return {
    versionId: passage.versionId,
    sectionId: passage.sectionId,
    documentTitle: passage.documentTitle,
    provenanceLabel: passage.provenanceLabel,
    resourceKind: passage.resourceKind,
    sectionLabel: passage.sectionLabel,
    pageStart: passage.pageStart,
    pageEnd: passage.pageEnd,
    countryCode: passage.countryCode,
    curriculumCode: passage.curriculumCode,
    subjectId: passage.subjectId,
    levelCode: passage.levelCode,
    languageCode: passage.languageCode,
    versionNumber: passage.versionNumber,
  };
}

function citationInScope(citation: TutorCitation, request: TutorRetrievalRequest) {
  return (
    citation.countryCode === request.countryCode &&
    citation.curriculumCode === request.curriculumCode &&
    citation.subjectId === request.subjectId &&
    citation.levelCode === request.levelCode &&
    citation.languageCode === request.languageCode &&
    (request.versionNumber === null || citation.versionNumber === request.versionNumber)
  );
}

function insufficient(
  reason: TutorResponseContract["insufficientReason"],
  syllabusContext: TutorCitation[] = [],
): TutorResponseContract {
  return {
    status: "insufficient_evidence",
    citationsMatchScope: false,
    citations: [],
    syllabusContext,
    insufficientReason: reason,
    answer: null,
    answerVerified: false,
    retrievalMethod: TUTOR_RETRIEVAL_METHOD,
    semanticSearch: false,
    limitations: TUTOR_RETRIEVAL_LIMITATIONS,
  };
}

/**
 * Builds the future tutor response from retrieved passages only.
 * It cannot add a citation that was not retrieved, and it never fills in an answer.
 */
export function assembleTutorResponse(
  request: TutorRetrievalRequest,
  payload: TutorRetrievalPayload,
): TutorResponseContract {
  if (!payload.entitled) return insufficient("not_entitled");
  if (payload.semanticSearch !== false || payload.method !== TUTOR_RETRIEVAL_METHOD) return insufficient("out_of_scope");
  if (payload.reason && payload.reason !== "no_approved_match") return insufficient(payload.reason);
  if (payload.passages.length === 0) return insufficient(payload.reason ?? "no_approved_match");

  const seen = new Set<string>();
  const teaching: TutorCitation[] = [];
  const syllabus: TutorCitation[] = [];
  for (const passage of payload.passages) {
    if (passage.role !== "reference") continue;
    if (seen.has(passage.sectionId)) continue;
    const citation = toCitation(passage);
    if (!citationInScope(citation, request)) continue;
    seen.add(passage.sectionId);
    if (passage.resourceKind === "teaching_explanation") teaching.push(citation);
    if (passage.resourceKind === "syllabus_objective") syllabus.push(citation);
  }

  if (request.purpose === "objectives") {
    if (syllabus.length === 0) return insufficient("no_approved_match");
    return {
      status: "citations_available",
      citationsMatchScope: true,
      citations: syllabus,
      syllabusContext: [],
      insufficientReason: null,
      answer: null,
      answerVerified: false,
      retrievalMethod: TUTOR_RETRIEVAL_METHOD,
      semanticSearch: false,
      limitations: TUTOR_RETRIEVAL_LIMITATIONS,
    };
  }

  if (teaching.length === 0) {
    return insufficient(syllabus.length > 0 ? "syllabus_only" : "no_approved_match", syllabus);
  }

  return {
    status: "citations_available",
    citationsMatchScope: true,
    citations: teaching,
    syllabusContext: syllabus,
    insufficientReason: null,
    answer: null,
    answerVerified: false,
    retrievalMethod: TUTOR_RETRIEVAL_METHOD,
    semanticSearch: false,
    limitations: TUTOR_RETRIEVAL_LIMITATIONS,
  };
}

/** Separates the fixed instruction from passage text. An empty citation list sends no passages. */
export function buildTutorEvidenceEnvelope(
  contract: TutorResponseContract,
  passages: readonly TutorPassage[],
): TutorEvidenceEnvelope {
  if (contract.status !== "citations_available" || contract.citations.length === 0) {
    return { system: TUTOR_SYSTEM_BOUNDARY, references: [], status: contract.status };
  }
  const cited = new Map(contract.citations.map((citation) => [citation.sectionId, citation]));
  const references = passages.flatMap((passage) => {
    const citation = cited.get(passage.sectionId);
    if (!citation || passage.role !== "reference") return [];
    return [
      {
        role: "reference" as const,
        untrusted: passage.untrusted || referenceLooksLikeInstructions(passage.text),
        text: passage.text,
        citation,
      },
    ];
  });
  return { system: TUTOR_SYSTEM_BOUNDARY, references, status: "citations_available" };
}
