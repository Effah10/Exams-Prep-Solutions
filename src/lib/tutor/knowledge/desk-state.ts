import type { TutorResourceKind } from "./limits.ts";

export type TutorDeskKind = TutorResourceKind | "";

export type TutorDeskStatus = "staged" | "draft" | "approved" | "withdrawn";

export type TutorDeskSnapshot = TutorDeskFields & {
  original: { id: string; filename: string; byteSize: number; sha256: string } | null;
  sourceId: string | null;
  versionId: string | null;
  versionNumber: number | null;
  approvedNumber: number | null;
  status: TutorDeskStatus;
  loadedRevision: string | null;
  /** False after a file replacement until the new extraction is saved. */
  extractionReviewed: boolean;
};

export type TutorDeskSection = {
  sectionLabel: string;
  pageStart: number | null;
  pageEnd: number | null;
  bodyText: string;
};

export type TutorDeskFields = {
  countryCode: string;
  curriculumCode: string;
  subjectId: string;
  levelCode: string;
  languageCode: string;
  documentTitle: string;
  resourceKind: TutorDeskKind;
  provenanceLabel: string;
  provenanceNote: string;
  sourceUri: string;
  sections: TutorDeskSection[];
};

/** The hash sent to save. A new draft, including a correction of an approved version, sends null. */
export function revisionForSave(status: TutorDeskStatus, loadedRevision: string | null) {
  if (status !== "draft") return null;
  return loadedRevision;
}

/** Approval is allowed only for the saved draft currently on screen. */
export function canApproveDisplayed(input: { status: TutorDeskStatus; dirty: boolean; loadedRevision: string | null }) {
  return input.status === "draft" && !input.dirty && /^[a-f0-9]{64}$/.test(input.loadedRevision ?? "");
}

export function canStartCorrection(status: TutorDeskStatus) {
  return status === "approved";
}

/**
 * A stale save or approval keeps the open edits.
 * Approval is not tried again with whatever hash is now stored.
 */
export function onTutorStale() {
  return { preserveEdits: true as const, offerLoadLatest: true as const, retryApproval: false as const };
}

export function nextDeskStep(code: string) {
  if (code === "stale") return "hold" as const;
  if (code) return "fail" as const;
  return "apply" as const;
}

export function deskFieldsDirty(saved: TutorDeskFields, current: TutorDeskFields) {
  return JSON.stringify(saved) !== JSON.stringify(current);
}

export const TUTOR_SOURCE_PAGE_SIZE = 20;

export function titleFromFilename(filename: string) {
  const base = filename.split(/[/\\]/).pop()?.trim() ?? "";
  return base.replace(/\.(txt|md)$/i, "").replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 200);
}

export function parseTutorSourcePage(value: string | string[] | undefined) {
  const raw = Number((Array.isArray(value) ? value[0] : value ?? "").trim());
  if (!Number.isInteger(raw) || raw < 1 || raw > 10000) return 1;
  return raw;
}

export function tutorSourceOffset(page: number, pageSize = TUTOR_SOURCE_PAGE_SIZE) {
  return (page - 1) * pageSize;
}

export function tutorScopeReady(fields: { countryCode: string; levelCode: string; languageCode: string }) {
  return fields.countryCode.trim() !== "" && fields.levelCode.trim() !== "" && fields.languageCode.trim() !== "";
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SLUG = /^[a-z0-9][a-z0-9-]{0,40}$/;

export type TutorFieldIssue =
  | "title"
  | "pages"
  | "section"
  | "subject"
  | "kind"
  | "country"
  | "curriculum"
  | "level"
  | "language"
  | "attribution";

export type TutorPlanSection = {
  sectionLabel: string;
  pageStart: number | null | "bad";
  pageEnd: number | null | "bad";
  bodyText: string;
};

/** Fields still needed before a draft can be approved. Empty means the 053 save can run. */
export function tutorApprovalGaps(input: {
  subjectId: string;
  resourceKind: string;
  countryCode: string;
  curriculumCode: string;
  levelCode: string;
  languageCode: string;
  provenanceLabel: string;
  sourceUri: string;
  sections: TutorPlanSection[];
}): TutorFieldIssue[] {
  const gaps: TutorFieldIssue[] = [];
  if (!UUID.test(input.subjectId.trim())) gaps.push("subject");
  if (input.resourceKind !== "syllabus_objective" && input.resourceKind !== "teaching_explanation") gaps.push("kind");
  if (!/^[A-Z]{2}$/.test(input.countryCode.trim().toUpperCase())) gaps.push("country");
  if (!SLUG.test(input.curriculumCode.trim().toLowerCase())) gaps.push("curriculum");
  if (!SLUG.test(input.levelCode.trim().toLowerCase())) gaps.push("level");
  if (!["en", "fr", "it"].includes(input.languageCode.trim().toLowerCase())) gaps.push("language");
  const publisher = input.provenanceLabel.trim();
  const uri = input.sourceUri.trim();
  const uriReady = uri.length >= 8 && uri.length <= 300 && /^https:\/\/\S+$/.test(uri);
  if (publisher.length < 8 && !uriReady) gaps.push("attribution");
  const sectionsReady = input.sections.length > 0 && input.sections.every((section) => {
    const label = section.sectionLabel.trim();
    const body = section.bodyText.trim();
    return label.length > 0 && label.length <= 120 && body.length > 0 && body.length <= 8000 && section.pageStart !== "bad" && section.pageEnd !== "bad" && (section.pageStart === null) === (section.pageEnd === null) && (section.pageStart === null || section.pageEnd === null || section.pageEnd >= section.pageStart);
  });
  if (!sectionsReady) gaps.push("section");
  return gaps;
}

/**
 * Incomplete work stays on the staged file. A real source is created only when
 * every approval field is present. Clearing a saved source's identity is refused
 * here so the screen does not send an empty country to the database.
 */
export function tutorSavePlan(input: {
  sourceId: string | null;
  documentTitle: string;
  sections: TutorPlanSection[];
  subjectId: string;
  resourceKind: string;
  countryCode: string;
  curriculumCode: string;
  levelCode: string;
  languageCode: string;
  provenanceLabel: string;
  sourceUri: string;
}): { route: "workspace" | "source"; issues: TutorFieldIssue[] } | { route: "invalid"; issues: TutorFieldIssue[] } {
  const issues: TutorFieldIssue[] = [];
  if (input.documentTitle.trim().length < 1) issues.push("title");
  if (input.sections.some((section) => section.pageStart === "bad" || section.pageEnd === "bad" || (section.pageStart === null) !== (section.pageEnd === null) || (typeof section.pageStart === "number" && typeof section.pageEnd === "number" && section.pageEnd < section.pageStart))) {
    issues.push("pages");
  }
  if (input.sections.some((section) => section.bodyText.trim().length < 1 || section.bodyText.trim().length > 8000)) issues.push("section");
  if (issues.length > 0) return { route: "invalid", issues };
  const gaps = tutorApprovalGaps(input);
  if (input.sourceId) {
    return gaps.length > 0 ? { route: "invalid", issues: gaps } : { route: "source", issues: [] };
  }
  return gaps.length > 0 ? { route: "workspace", issues: gaps } : { route: "source", issues: [] };
}

/** The attribution stored on a real source. A typed URL is used only when no publisher name was given. */
export function tutorSourceAttribution(publisher: string, sourceUri: string) {
  const label = publisher.trim();
  const uri = sourceUri.trim();
  if (label.length >= 8) return { provenanceLabel: label, sourceUri: uri || null };
  if (uri.length >= 8 && uri.length <= 300 && /^https:\/\/\S+$/.test(uri)) return { provenanceLabel: uri, sourceUri: uri };
  return null;
}

/**
 * A reviewed workspace shows its saved sections.
 * A replacement, or a file with no workspace, shows the current file's extraction.
 */
export function tutorReloadSections<T>(input: {
  workspace: { extractionReviewed: boolean; sections: readonly T[] } | null;
  extracted: readonly T[];
}): readonly T[] {
  if (input.workspace?.extractionReviewed) return input.workspace.sections;
  return input.extracted;
}

export function tutorSearchReady(input: { countryCode: string; curriculumCode: string; subjectId: string; levelCode: string; languageCode: string }) {
  return /^[A-Z]{2}$/.test(input.countryCode.trim().toUpperCase())
    && SLUG.test(input.curriculumCode.trim().toLowerCase())
    && UUID.test(input.subjectId.trim())
    && SLUG.test(input.levelCode.trim().toLowerCase())
    && ["en", "fr", "it"].includes(input.languageCode.trim().toLowerCase());
}

/** Search uses the saved source, including its material type. Unsaved form edits are ignored. */
export function tutorSavedSearchScope(source: {
  countryCode: string;
  curriculumCode: string;
  subjectId: string;
  levelCode: string;
  languageCode: string;
  resourceKind: string;
}) {
  const resourceKind = source.resourceKind === "syllabus_objective" || source.resourceKind === "teaching_explanation" ? source.resourceKind : "";
  return {
    countryCode: source.countryCode,
    curriculumCode: source.curriculumCode,
    subjectId: source.subjectId,
    levelCode: source.levelCode,
    languageCode: source.languageCode,
    resourceKind,
    ready: tutorSearchReady(source) && resourceKind !== "",
  };
}

export function tutorSearchView(input: { approvedCount: number; passages: number }) {
  if (input.approvedCount < 1) return "none" as const;
  if (input.passages < 1) return "nomatch" as const;
  return "hits" as const;
}

/** A blank section added on this page can be removed at once. Any other section asks first. */
export function tutorSectionRemoval(section: { added: boolean; sectionLabel: string; pageStart: string; pageEnd: string; bodyText: string }) {
  const blank = [section.sectionLabel, section.pageStart, section.pageEnd, section.bodyText].every((part) => part.trim() === "");
  return section.added && blank ? "immediate" as const : "confirm" as const;
}

export type TutorSourceFilters = {
  q: string;
  country: string;
  curriculum: string;
  subject: string;
  level: string;
  language: string;
  kind: string;
  status: string;
};

function one(value: string | string[] | undefined) {
  return (Array.isArray(value) ? value[0] : value ?? "").trim().slice(0, 120);
}

export function parseTutorSourceFilters(params: Record<string, string | string[] | undefined>): TutorSourceFilters {
  const status = one(params.status);
  const kind = one(params.kind);
  const language = one(params.language).toLowerCase();
  return {
    q: one(params.q),
    country: one(params.country).toUpperCase(),
    curriculum: one(params.curriculum).toLowerCase(),
    subject: one(params.subject),
    level: one(params.level).toLowerCase(),
    language: language === "en" || language === "fr" || language === "it" ? language : "",
    kind: kind === "syllabus_objective" || kind === "teaching_explanation" ? kind : "",
    status: status === "staged" || status === "draft" || status === "approved" || status === "withdrawn" ? status : "",
  };
}
