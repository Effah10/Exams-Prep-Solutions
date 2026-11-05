import {
  TUTOR_MATH_TERMS,
  TUTOR_MAX_PASSAGE_CHARS,
  TUTOR_MAX_PASSAGES,
  TUTOR_MAX_QUERY_CHARS,
  TUTOR_MAX_QUERY_TOKENS,
  TUTOR_MIN_PASSAGE_OVERLAP,
  TUTOR_MIN_TOKEN_CHARS,
  TUTOR_RETRIEVAL_LIMITATIONS,
  TUTOR_RETRIEVAL_METHOD,
  TUTOR_STOP_WORDS,
  TUTOR_SYSTEM_BOUNDARY,
} from "./limits.ts";
import type { TutorEmbeddingHit } from "./embedding.ts";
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
const MATH_TERMS = new Set<string>(TUTOR_MATH_TERMS);

/** Prefer two shared tokens; a one-word query may still match on that single token. */
function passageOverlapEnough(overlap: number, queryTokenCount: number) {
  return overlap >= Math.min(TUTOR_MIN_PASSAGE_OVERLAP, Math.max(queryTokenCount, 1));
}
const SUPERSCRIPTS: Record<string, string> = {
  "⁰": "0",
  "¹": "1",
  "²": "2",
  "³": "3",
  "⁴": "4",
  "⁵": "5",
  "⁶": "6",
  "⁷": "7",
  "⁸": "8",
  "⁹": "9",
};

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

/** Same token rules as tutor_knowledge_tokens in migration 063. */
export function normalizeTutorText(text: string) {
  return text
    .toLocaleLowerCase("en")
    .replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹]/g, (char) => SUPERSCRIPTS[char] ?? char)
    .replace(/([a-z])\^(\d)/g, "$1$2");
}

function keepTutorToken(token: string) {
  if (STOP.has(token)) return false;
  if (token.length >= TUTOR_MIN_TOKEN_CHARS) return true;
  if (MATH_TERMS.has(token)) return true;
  return /^[a-z]\d+$/.test(token);
}

export function tutorTokens(text: string) {
  const seen = new Set<string>();
  for (const token of normalizeTutorText(text).split(/[^\p{L}\p{N}]+/u)) {
    if (!keepTutorToken(token)) continue;
    seen.add(token);
    if (token.length >= 5 && token.endsWith("s") && !token.endsWith("ss")) seen.add(token.slice(0, -1));
  }
  return [...seen].sort();
}

/** Longest words first, then alphabetical, so a long query keeps its content words. */
export function tutorQueryTokens(text: string) {
  return [...tutorTokens(text)]
    .sort((left, right) => right.length - left.length || (left < right ? -1 : left > right ? 1 : 0))
    .slice(0, TUTOR_MAX_QUERY_TOKENS);
}

const TOKEN_CHAR = /[\p{L}\p{N}]/u;

function stemOf(token: string) {
  if (token.length >= 5 && token.endsWith("s") && !token.endsWith("ss")) return token.slice(0, -1);
  return null;
}

/**
 * Complete tokens in the stored text, with the original start of each one.
 * x^2 and x² become x2, and the start stays on the original character.
 */
function tutorTokenSpans(text: string) {
  const units: { ch: string; start: number }[] = [];
  let offset = 0;
  for (const ch of text) {
    const mapped = SUPERSCRIPTS[ch] ?? ch.toLocaleLowerCase("en");
    for (const piece of mapped) units.push({ ch: piece, start: offset });
    offset += ch.length;
  }
  const spans: { form: string; start: number }[] = [];
  let index = 0;
  while (index < units.length) {
    const ch = units[index].ch;
    const caret = units[index + 1]?.ch === "^";
    const digit = (units[index + 2]?.ch ?? "") >= "0" && (units[index + 2]?.ch ?? "") <= "9";
    if (ch >= "a" && ch <= "z" && caret && digit) {
      let end = index + 2;
      while ((units[end + 1]?.ch ?? "") >= "0" && (units[end + 1]?.ch ?? "") <= "9") end += 1;
      const digits = units.slice(index + 2, end + 1).map((unit) => unit.ch).join("");
      spans.push({ form: `${ch}${digits}`, start: units[index].start });
      index = end + 1;
      continue;
    }
    if (TOKEN_CHAR.test(ch)) {
      let end = index;
      while (units[end + 1] && TOKEN_CHAR.test(units[end + 1].ch)) end += 1;
      spans.push({
        form: units.slice(index, end + 1).map((unit) => unit.ch).join(""),
        start: units[index].start,
      });
      index = end + 1;
      continue;
    }
    index += 1;
  }
  return spans;
}

/** Earliest complete token, including a trailing s and the original form of x^2 or x². */
export function tutorMatchAt(text: string, token: string) {
  let at = -1;
  for (const span of tutorTokenSpans(text)) {
    if (span.form !== token && stemOf(span.form) !== token) continue;
    if (at < 0 || span.start < at) at = span.start;
  }
  return at;
}

/**
 * Up to 700 characters around the densest complete query-token window.
 * Tie-break prefers the earlier start. A heading-only miss stays at the start.
 */
export function clipPassage(text: string, tokens: readonly string[] = []) {
  if (text.length <= TUTOR_MAX_PASSAGE_CHARS) return { text, truncated: false };
  if (tokens.length === 0) return { text: text.slice(0, TUTOR_MAX_PASSAGE_CHARS), truncated: true };

  const wanted = new Set(tokens);
  const matchStarts: number[] = [];
  for (const span of tutorTokenSpans(text)) {
    const stem = stemOf(span.form);
    if (wanted.has(span.form) || (stem != null && wanted.has(stem))) matchStarts.push(span.start);
  }
  if (matchStarts.length === 0) return { text: text.slice(0, TUTOR_MAX_PASSAGE_CHARS), truncated: true };

  let bestStart = 0;
  let bestScore = -1;
  for (const at of matchStarts) {
    let start = Math.max(0, at - 80);
    if (start > 0) {
      const space = text.slice(start, start + 40).indexOf(" ");
      if (space >= 0) start += space + 1;
    }
    const window = text.slice(start, Math.min(text.length, start + TUTOR_MAX_PASSAGE_CHARS));
    const windowTokens = new Set(tutorTokens(window));
    let score = 0;
    for (const token of tokens) if (windowTokens.has(token)) score += 1;
    if (score > bestScore || (score === bestScore && start < bestStart)) {
      bestScore = score;
      bestStart = start;
    }
  }
  const end = Math.min(text.length, bestStart + TUTOR_MAX_PASSAGE_CHARS);
  return { text: text.slice(bestStart, end), truncated: bestStart > 0 || end < text.length };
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

/** Approved teaching in the requested scope. Draft, withdrawn and other scopes do not count. */
export function tutorHasApprovedTeaching(
  documents: readonly TutorKnowledgeDocument[],
  request: TutorRetrievalRequest,
) {
  return documents.some((document) => document.resourceKind === "teaching_explanation" && inScope(document, request));
}

export type TutorPassageSupportBody = {
  bodyText: string;
  versionId: string;
};

/**
 * Attach unclipped bodies for conflict checks only.
 * Bodies must match the retrieved section id and version, and contain the clipped excerpt.
 */
export function attachTutorPassageSupportText(
  passages: readonly TutorPassage[],
  bodiesBySectionId: ReadonlyMap<string, TutorPassageSupportBody>,
): TutorPassage[] {
  return passages.map((passage) => {
    const row = bodiesBySectionId.get(passage.sectionId);
    if (!row || row.versionId !== passage.versionId) return passage;
    if (passage.text.length > 0 && !row.bodyText.includes(passage.text)) return passage;
    if (passage.supportText === row.bodyText) return passage;
    return { ...passage, supportText: row.bodyText };
  });
}

/**
 * Rebuild prompt/citation excerpts from the version-bound body so the model,
 * citation, and claim check share the same window.
 */
export function realignTutorPassageExcerpts(passages: readonly TutorPassage[], query: string): TutorPassage[] {
  const tokens = tutorQueryTokens(query);
  return passages.map((passage) => {
    if (!passage.supportText) return passage;
    const clipped = clipPassage(passage.supportText, tokens);
    if (clipped.text === passage.text && clipped.truncated === passage.truncated) return passage;
    return { ...passage, text: clipped.text, truncated: clipped.truncated };
  });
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
  const used = tutorQueryTokens(query);
  if (used.length === 0) return emptyPayload("empty_query", false, false);

  const ranked = documents.flatMap((document) => {
    if (!inScope(document, request)) return [];
    const sectionTokens = new Set([
      ...tutorTokens(document.bodyText),
      ...tutorTokens(document.sectionLabel),
    ]);
    const overlap = used.filter((token) => sectionTokens.has(token)).length;
    if (!passageOverlapEnough(overlap, used.length)) return [];
    const clipped = clipPassage(document.bodyText, used);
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
      supportText: document.bodyText,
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

const TUTOR_MAX_SYLLABUS_CONTEXT = 2;

/**
 * Teaching explanations are ranked and capped on their own.
 * Syllabus matches may be listed as context but never take a teaching slot.
 */
export function retrieveTutorAnswerEvidence(
  documents: readonly TutorKnowledgeDocument[],
  request: TutorRetrievalRequest,
  embeddingHits?: readonly TutorEmbeddingHit[] | null,
  hashChunk: (text: string) => string = () => "",
): {
  teaching: TutorPassage[];
  syllabus: TutorPassage[];
  queryTruncated: boolean;
  teachingOmitted: boolean;
  reason: TutorRetrievalPayload["reason"];
} {
  const query = request.query.trim();
  if (query.length > TUTOR_MAX_QUERY_CHARS) {
    return { teaching: [], syllabus: [], queryTruncated: false, teachingOmitted: false, reason: "query_too_long" };
  }
  const tokens = tutorTokens(query);
  const queryTruncated = tokens.length > TUTOR_MAX_QUERY_TOKENS;
  const used = tutorQueryTokens(query);
  if (used.length === 0) {
    return { teaching: [], syllabus: [], queryTruncated: false, teachingOmitted: false, reason: "empty_query" };
  }

  const teachingAll: TutorPassage[] = [];
  const syllabusAll: TutorPassage[] = [];
  for (const document of documents) {
    if (!inScope(document, request)) continue;
    const sectionTokens = new Set([
      ...tutorTokens(document.bodyText),
      ...tutorTokens(document.sectionLabel),
    ]);
    const overlap = used.filter((token) => sectionTokens.has(token)).length;
    if (!passageOverlapEnough(overlap, used.length)) continue;
    const clipped = clipPassage(document.bodyText, used);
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
      supportText: document.bodyText,
      truncated: clipped.truncated,
    };
    if (document.resourceKind === "teaching_explanation") teachingAll.push(passage);
    else if (document.resourceKind === "syllabus_objective") syllabusAll.push(passage);
  }

  const seen = new Set(teachingAll.map((passage) => passage.sectionId));
  for (const hit of embeddingHits ?? []) {
    if (seen.has(hit.sectionId)) continue;
    const document = documents.find((item) => item.sectionId === hit.sectionId);
    if (!document || document.resourceKind !== "teaching_explanation") continue;
    if (!inScope(document, request)) continue;
    if (document.versionId !== hit.versionId) continue;
    if (!hit.chunkText || !document.bodyText.includes(hit.chunkText)) continue;
    if (hit.contentSha256 !== hashChunk(hit.chunkText)) continue;
    const text = hit.chunkText;
    teachingAll.push({
      role: "reference",
      untrusted: referenceLooksLikeInstructions(text),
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
      overlap: 0,
      similarity: hit.similarity,
      text,
      supportText: document.bodyText,
      truncated: document.bodyText !== text,
    });
    seen.add(hit.sectionId);
  }

  const byRank = (a: TutorPassage, b: TutorPassage) => {
    if (b.overlap !== a.overlap) return b.overlap - a.overlap;
    if (b.versionNumber !== a.versionNumber) return b.versionNumber - a.versionNumber;
    const aPage = a.pageStart ?? Number.MAX_SAFE_INTEGER;
    const bPage = b.pageStart ?? Number.MAX_SAFE_INTEGER;
    if (aPage !== bPage) return aPage - bPage;
    if (a.sectionOrder !== b.sectionOrder) return a.sectionOrder - b.sectionOrder;
    return a.sectionId < b.sectionId ? -1 : a.sectionId > b.sectionId ? 1 : 0;
  };
  teachingAll.sort(byRank);
  syllabusAll.sort(byRank);

  const teaching = teachingAll.slice(0, TUTOR_MAX_PASSAGES);
  const syllabus = syllabusAll.slice(0, TUTOR_MAX_SYLLABUS_CONTEXT);
  return {
    teaching,
    syllabus,
    queryTruncated,
    teachingOmitted: teachingAll.length > TUTOR_MAX_PASSAGES,
    reason: teaching.length === 0 ? (syllabus.length > 0 ? null : "no_approved_match") : null,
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
