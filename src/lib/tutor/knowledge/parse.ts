import { TUTOR_RETRIEVAL_METHOD } from "./limits.ts";
import { referenceLooksLikeInstructions } from "./retrieve.ts";
import type { TutorPassage, TutorRetrievalPayload, TutorRetrievalReason } from "./types.ts";

const REASONS = new Set<TutorRetrievalReason>([
  "empty_query",
  "no_approved_match",
  "not_entitled",
  "subject_unavailable",
  "out_of_scope",
  "query_too_long",
]);

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function text(value: unknown) {
  return typeof value === "string" ? value : null;
}

function integer(value: unknown) {
  return typeof value === "number" && Number.isInteger(value) ? value : null;
}

function page(value: unknown) {
  if (value === null || value === undefined) return null;
  const parsed = integer(value);
  if (parsed === null || parsed < 1) return null;
  return parsed;
}

function passage(value: unknown): TutorPassage | null {
  const row = record(value);
  if (!row || row.role !== "reference") return null;
  const versionId = text(row.versionId);
  const sectionId = text(row.sectionId);
  const sourceId = text(row.sourceId);
  const documentTitle = text(row.documentTitle);
  const sectionLabel = text(row.sectionLabel);
  const countryCode = text(row.countryCode);
  const curriculumCode = text(row.curriculumCode);
  const subjectId = text(row.subjectId);
  const levelCode = text(row.levelCode);
  const languageCode = text(row.languageCode);
  const provenanceLabel = text(row.provenanceLabel);
  const body = text(row.text);
  const versionNumber = integer(row.versionNumber);
  const sectionOrder = integer(row.sectionOrder);
  const overlap = integer(row.overlap);
  const kind = row.resourceKind;
  if (
    !versionId ||
    !sectionId ||
    !sourceId ||
    !documentTitle ||
    !sectionLabel ||
    !countryCode ||
    !curriculumCode ||
    !subjectId ||
    !levelCode ||
    !languageCode ||
    !provenanceLabel ||
    body === null ||
    versionNumber === null ||
    versionNumber < 1 ||
    sectionOrder === null ||
    sectionOrder < 0 ||
    overlap === null ||
    overlap < 1
  ) {
    return null;
  }
  if (kind !== "syllabus_objective" && kind !== "teaching_explanation") return null;
  const supportText = text(row.supportText);
  return {
    role: "reference",
    untrusted: referenceLooksLikeInstructions(body),
    versionId,
    sectionId,
    sourceId,
    documentTitle,
    resourceKind: kind,
    sectionLabel,
    sectionOrder,
    pageStart: page(row.pageStart),
    pageEnd: page(row.pageEnd),
    countryCode,
    curriculumCode,
    subjectId,
    levelCode,
    languageCode,
    versionNumber,
    provenanceLabel,
    overlap,
    text: body,
    ...(supportText ? { supportText } : {}),
    truncated: row.truncated === true,
  };
}

/** Drops malformed rows. A payload that claims semantic search is refused. */
export function parseTutorRetrieval(value: unknown): TutorRetrievalPayload | null {
  const row = record(value);
  if (!row || row.method !== TUTOR_RETRIEVAL_METHOD || row.semanticSearch !== false) return null;
  const reason = row.reason === null || row.reason === undefined ? null : text(row.reason);
  if (reason !== null && !REASONS.has(reason as TutorRetrievalReason)) return null;
  const passages = Array.isArray(row.passages) ? row.passages.flatMap((item) => {
    const parsed = passage(item);
    return parsed ? [parsed] : [];
  }) : null;
  if (!passages || typeof row.entitled !== "boolean") return null;
  if (!row.entitled) {
    return {
      entitled: false,
      method: TUTOR_RETRIEVAL_METHOD,
      semanticSearch: false,
      reason: "not_entitled",
      queryTruncated: false,
      matchesOmitted: false,
      passages: [],
    };
  }
  return {
    entitled: true,
    method: TUTOR_RETRIEVAL_METHOD,
    semanticSearch: false,
    reason: reason as TutorRetrievalReason | null,
    queryTruncated: row.queryTruncated === true,
    matchesOmitted: row.matchesOmitted === true,
    passages,
  };
}
