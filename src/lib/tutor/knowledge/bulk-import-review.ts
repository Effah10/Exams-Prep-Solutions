import type { TutorImportSuggestion } from "./import-suggest.ts";
import type { TutorResourceKind } from "./limits.ts";

/** Prefill for new Ghana WASSCE SHS imports. Retrieval level stays `shs`. */
export const TUTOR_BULK_IMPORT_SCOPE_DEFAULTS = {
  countryCode: "GH",
  curriculumCode: "wassce",
  levelCode: "shs",
  languageCode: "en",
} as const;

export const TUTOR_CLIENT_SUPPLIED_PROVENANCE = "Client supplied learning material";

export type TutorBulkReviewFields = {
  documentTitle: string;
  subjectId: string;
  countryCode: string;
  curriculumCode: string;
  levelCode: string;
  languageCode: string;
  resourceKind: TutorResourceKind | "";
  provenanceLabel: string;
  provenanceNote: string;
  yearHint: "1" | "2" | "3" | "";
  subjectMapping: "matched" | "unsupported" | "missing" | "unmatched" | "conflict" | "not_tutor_enabled" | "";
  suggestedSubjectLabel: string;
  kindConfidence: "high" | "low" | "";
  confirmed: boolean;
  savedRevision: string | null;
  sourceId: string | null;
  versionId: string | null;
};

export function emptyTutorBulkReviewFields(): TutorBulkReviewFields {
  return {
    documentTitle: "",
    subjectId: "",
    countryCode: TUTOR_BULK_IMPORT_SCOPE_DEFAULTS.countryCode,
    curriculumCode: TUTOR_BULK_IMPORT_SCOPE_DEFAULTS.curriculumCode,
    levelCode: TUTOR_BULK_IMPORT_SCOPE_DEFAULTS.levelCode,
    languageCode: TUTOR_BULK_IMPORT_SCOPE_DEFAULTS.languageCode,
    resourceKind: "",
    provenanceLabel: "",
    provenanceNote: "",
    yearHint: "",
    subjectMapping: "",
    suggestedSubjectLabel: "",
    kindConfidence: "",
    confirmed: false,
    savedRevision: null,
    sourceId: null,
    versionId: null,
  };
}

/** Fill blank fields only. Never overwrite a non-empty value or a saved revision. */
export function applyTutorBulkDefaultsToReview(
  row: TutorBulkReviewFields,
  defaults: Partial<TutorBulkReviewFields>,
  options?: { onlyUnset?: boolean },
): TutorBulkReviewFields {
  const onlyUnset = options?.onlyUnset !== false;
  const next = { ...row };
  const keys = [
    "documentTitle",
    "subjectId",
    "countryCode",
    "curriculumCode",
    "levelCode",
    "languageCode",
    "resourceKind",
    "provenanceLabel",
    "provenanceNote",
  ] as const;
  for (const key of keys) {
    const incoming = defaults[key];
    if (incoming === undefined || incoming === null) continue;
    if (typeof incoming === "string" && incoming.trim() === "") continue;
    const current = String(next[key] ?? "").trim();
    if (onlyUnset && current !== "") {
      // Honest client-supplied placeholder stays replaceable by an explicit shared publisher.
      if (
        key !== "provenanceLabel"
        || current !== TUTOR_CLIENT_SUPPLIED_PROVENANCE
        || String(incoming).trim() === TUTOR_CLIENT_SUPPLIED_PROVENANCE
      ) {
        continue;
      }
    }
    (next as Record<string, unknown>)[key] = incoming;
  }
  return next;
}

/** Workspace metadata can persist without a subject; approval still requires full attention clear. */
export function tutorBulkReviewCanPersistWorkspace(row: Pick<TutorBulkReviewFields, "documentTitle">) {
  return row.documentTitle.trim().length > 0;
}

export function tutorBulkReviewNeedsAttention(row: Pick<TutorBulkReviewFields, "subjectMapping" | "subjectId" | "resourceKind" | "documentTitle" | "provenanceLabel" | "kindConfidence">) {
  if (!row.documentTitle.trim()) return true;
  if (
    !row.subjectId
    || row.subjectMapping === "unsupported"
    || row.subjectMapping === "unmatched"
    || row.subjectMapping === "missing"
    || row.subjectMapping === "conflict"
    || row.subjectMapping === "not_tutor_enabled"
  ) return true;
  if (!row.resourceKind) return true;
  if (row.kindConfidence === "low") return true;
  if (!row.provenanceLabel.trim()) return true;
  return false;
}

export function tutorBulkReviewAttentionReasons(row: TutorBulkReviewFields): Array<"title" | "subject" | "kind" | "provenance" | "kind_low"> {
  const reasons: Array<"title" | "subject" | "kind" | "provenance" | "kind_low"> = [];
  if (!row.documentTitle.trim()) reasons.push("title");
  if (
    !row.subjectId
    || row.subjectMapping === "unsupported"
    || row.subjectMapping === "unmatched"
    || row.subjectMapping === "missing"
    || row.subjectMapping === "conflict"
    || row.subjectMapping === "not_tutor_enabled"
  ) {
    reasons.push("subject");
  }
  if (!row.resourceKind) reasons.push("kind");
  else if (row.kindConfidence === "low") reasons.push("kind_low");
  if (!row.provenanceLabel.trim()) reasons.push("provenance");
  return reasons;
}

export type TutorBulkKindApplyMode = "set" | "preserve";

/** Warn when a batch would replace differing existing material types. */
export function tutorBulkKindConflict(
  rows: readonly { resourceKind: TutorResourceKind | "" }[],
  chosen: TutorResourceKind | "",
  mode: TutorBulkKindApplyMode,
) {
  if (mode === "preserve" || !chosen) {
    return { conflict: false as const, existingKinds: [] as TutorResourceKind[] };
  }
  const existing = [...new Set(rows.map((row) => row.resourceKind).filter((kind): kind is TutorResourceKind => Boolean(kind)))];
  const conflict = existing.some((kind) => kind !== chosen);
  return { conflict, existingKinds: existing };
}

export function applyTutorBulkKindToReviews(
  rows: Record<string, TutorBulkReviewFields>,
  selectedIds: readonly string[],
  chosen: TutorResourceKind | "",
  mode: TutorBulkKindApplyMode,
): Record<string, TutorBulkReviewFields> {
  if (mode === "preserve" || !chosen) return rows;
  const next = { ...rows };
  for (const id of selectedIds) {
    const row = next[id];
    if (!row) continue;
    next[id] = { ...row, resourceKind: chosen, kindConfidence: "high", confirmed: false };
  }
  return next;
}

export function retrievalLevelFromSuggestion(levelCode: TutorImportSuggestion["levelCode"]): "shs" | "jhs" | "" {
  if (levelCode === "jhs") return "jhs";
  if (levelCode === "shs" || levelCode === "shs1" || levelCode === "shs2" || levelCode === "shs3") return "shs";
  return "";
}

export function yearHintFromSuggestion(levelCode: TutorImportSuggestion["levelCode"]): "1" | "2" | "3" | "" {
  if (levelCode === "shs1") return "1";
  if (levelCode === "shs2") return "2";
  if (levelCode === "shs3") return "3";
  return "";
}

export function formatYearHintNote(yearHint: "1" | "2" | "3" | "", existingNote: string) {
  if (!yearHint) return existingNote;
  if (/\byear\s*[123]\b|\bshs\s*[123]\b/i.test(existingNote)) return existingNote;
  const prefix = `SHS Year ${yearHint}.`;
  return existingNote.trim() ? `${prefix} ${existingNote.trim()}` : prefix;
}
