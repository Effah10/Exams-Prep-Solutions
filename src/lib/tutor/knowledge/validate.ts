import {
  TUTOR_LANGUAGE_CODES,
  TUTOR_MAX_LABEL_CHARS,
  TUTOR_MAX_NOTE_CHARS,
  TUTOR_MAX_PAGE,
  TUTOR_MAX_PROVENANCE_CHARS,
  TUTOR_MAX_QUERY_CHARS,
  TUTOR_MAX_REASON_CHARS,
  TUTOR_MAX_SECTION_CHARS,
  TUTOR_MAX_SECTIONS,
  TUTOR_MAX_TITLE_CHARS,
  TUTOR_MIN_PROVENANCE_CHARS,
  TUTOR_MIN_REASON_CHARS,
  TUTOR_RESOURCE_KINDS,
  type TutorLanguageCode,
  type TutorResourceKind,
} from "./limits.ts";
import type { TutorDraftInput, TutorRetrievalRequest, TutorSectionInput } from "./types.ts";

export type TutorDraftProblem =
  | "invalid"
  | "country"
  | "curriculum"
  | "subject"
  | "level"
  | "language"
  | "title"
  | "kind"
  | "provenance"
  | "note"
  | "uri"
  | "sections"
  | "revision";

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function clean(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function page(value: unknown): number | null | "bad" {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > TUTOR_MAX_PAGE) return "bad";
  return value;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function validateTutorDraft(value: unknown): { ok: true; value: TutorDraftInput } | { ok: false; code: TutorDraftProblem } {
  const row = record(value);
  if (!row) return { ok: false, code: "invalid" };

  const countryCode = clean(row.countryCode).toUpperCase();
  if (!/^[A-Z]{2}$/.test(countryCode)) return { ok: false, code: "country" };

  const curriculumCode = clean(row.curriculumCode).toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]{0,40}$/.test(curriculumCode)) return { ok: false, code: "curriculum" };

  const subjectId = clean(row.subjectId).toLowerCase();
  if (!UUID.test(subjectId)) return { ok: false, code: "subject" };

  const levelCode = clean(row.levelCode).toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]{0,40}$/.test(levelCode)) return { ok: false, code: "level" };

  const languageCode = clean(row.languageCode).toLowerCase();
  if (!(TUTOR_LANGUAGE_CODES as readonly string[]).includes(languageCode)) return { ok: false, code: "language" };

  const documentTitle = clean(row.documentTitle);
  if (documentTitle.length < 1 || documentTitle.length > TUTOR_MAX_TITLE_CHARS) return { ok: false, code: "title" };

  const resourceKind = clean(row.resourceKind);
  if (!(TUTOR_RESOURCE_KINDS as readonly string[]).includes(resourceKind)) return { ok: false, code: "kind" };

  const provenanceLabel = clean(row.provenanceLabel);
  if (provenanceLabel.length < TUTOR_MIN_PROVENANCE_CHARS || provenanceLabel.length > TUTOR_MAX_PROVENANCE_CHARS) {
    return { ok: false, code: "provenance" };
  }

  const noteRaw = clean(row.provenanceNote);
  if (noteRaw.length > TUTOR_MAX_NOTE_CHARS) return { ok: false, code: "note" };

  const uriRaw = clean(row.sourceUri);
  if (uriRaw.length > 300 || (uriRaw && !/^https:\/\/\S+$/.test(uriRaw))) return { ok: false, code: "uri" };

  const sourceRaw = row.sourceId;
  const sourceId = sourceRaw === null || sourceRaw === undefined || sourceRaw === "" ? null : clean(sourceRaw).toLowerCase();
  if (sourceId !== null && !UUID.test(sourceId)) return { ok: false, code: "invalid" };

  const revisionRaw = row.expectedRevision;
  const expectedRevision =
    revisionRaw === null || revisionRaw === undefined || revisionRaw === "" ? null : clean(revisionRaw).toLowerCase();
  if (expectedRevision !== null && !/^[a-f0-9]{64}$/.test(expectedRevision)) return { ok: false, code: "revision" };

  if (!Array.isArray(row.sections) || row.sections.length < 1 || row.sections.length > TUTOR_MAX_SECTIONS) {
    return { ok: false, code: "sections" };
  }

  const sections: TutorSectionInput[] = [];
  for (const item of row.sections) {
    const section = record(item);
    if (!section) return { ok: false, code: "sections" };
    const sectionLabel = clean(section.sectionLabel);
    const bodyText = typeof section.bodyText === "string" ? section.bodyText.trim() : "";
    const pageStart = page(section.pageStart);
    const pageEnd = page(section.pageEnd);
    if (
      sectionLabel.length < 1 ||
      sectionLabel.length > TUTOR_MAX_LABEL_CHARS ||
      bodyText.length < 1 ||
      bodyText.length > TUTOR_MAX_SECTION_CHARS ||
      pageStart === "bad" ||
      pageEnd === "bad" ||
      (pageStart === null) !== (pageEnd === null) ||
      (pageStart !== null && pageEnd !== null && pageEnd < pageStart)
    ) {
      return { ok: false, code: "sections" };
    }
    sections.push({ sectionLabel, pageStart, pageEnd, bodyText });
  }

  return {
    ok: true,
    value: {
      sourceId,
      countryCode,
      curriculumCode,
      subjectId,
      levelCode,
      languageCode: languageCode as TutorLanguageCode,
      documentTitle,
      resourceKind: resourceKind as TutorResourceKind,
      provenanceLabel,
      provenanceNote: noteRaw || null,
      sourceUri: uriRaw || null,
      sections,
      expectedRevision,
      acceptedPartialExtraction: row.acceptedPartialExtraction === true,
    },
  };
}

export function validateTutorRetrievalRequest(value: unknown): { ok: true; value: TutorRetrievalRequest } | { ok: false; code: "invalid" | "query_too_long" } {
  const row = record(value);
  if (!row) return { ok: false, code: "invalid" };
  const countryCode = clean(row.countryCode).toUpperCase();
  const curriculumCode = clean(row.curriculumCode).toLowerCase();
  const subjectId = clean(row.subjectId).toLowerCase();
  const levelCode = clean(row.levelCode).toLowerCase();
  const languageCode = clean(row.languageCode).toLowerCase();
  const query = typeof row.query === "string" ? row.query.trim() : "";
  const purpose = row.purpose;
  const versionRaw = row.versionNumber;
  const versionNumber = versionRaw === null || versionRaw === undefined || versionRaw === "" ? null : versionRaw;
  if (
    !/^[A-Z]{2}$/.test(countryCode) ||
    !/^[a-z0-9][a-z0-9-]{0,40}$/.test(curriculumCode) ||
    !UUID.test(subjectId) ||
    !/^[a-z0-9][a-z0-9-]{0,40}$/.test(levelCode) ||
    !(TUTOR_LANGUAGE_CODES as readonly string[]).includes(languageCode) ||
    (purpose !== "teaching" && purpose !== "objectives") ||
    (versionNumber !== null && (typeof versionNumber !== "number" || !Number.isInteger(versionNumber) || versionNumber < 1))
  ) {
    return { ok: false, code: "invalid" };
  }
  if (query.length > TUTOR_MAX_QUERY_CHARS) return { ok: false, code: "query_too_long" };
  return {
    ok: true,
    value: {
      countryCode,
      curriculumCode,
      subjectId,
      levelCode,
      languageCode,
      versionNumber,
      purpose,
      query,
    },
  };
}

export function validateWithdrawalReason(value: unknown) {
  const reason = clean(value);
  if (reason.length < TUTOR_MIN_REASON_CHARS || reason.length > TUTOR_MAX_REASON_CHARS) return null;
  return reason;
}
