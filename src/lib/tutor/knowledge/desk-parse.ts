import type { TutorDeskSnapshot, TutorDeskStatus } from "./desk-state.ts";
import type { TutorResourceKind } from "./limits.ts";
import type { TutorKnowledgeDocument } from "./types.ts";

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function text(value: unknown) {
  return typeof value === "string" ? value : null;
}

function optionalText(value: unknown) {
  if (value === null || value === undefined) return null;
  return text(value);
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

function kind(value: unknown): TutorResourceKind | null {
  return value === "syllabus_objective"
    || value === "teaching_explanation"
    || value === "exercise"
    || value === "answer_key"
    || value === "marking_scheme"
    ? value
    : null;
}

function status(value: unknown): TutorDeskStatus | null {
  return value === "staged" || value === "draft" || value === "approved" || value === "withdrawn" ? value : null;
}

export type TutorPageGap = { start: number; end: number };

export type TutorPageCoverage = {
  start: number | null;
  end: number | null;
  pages: number[];
  /** Visually confirmed blank PDF pages; separate from approved text pages. */
  blankPages?: number[];
  gaps: TutorPageGap[];
  complete: boolean;
};

export type TutorSourceFragment = {
  originalId: string | null;
  sourceId: string | null;
  rangeStart: number | null;
  rangeEnd: number | null;
  status: TutorDeskStatus | null;
  details: "saved" | "unsaved" | "none" | null;
};

export type TutorSourceListItem = {
  sourceId: string | null;
  documentTitle: string | null;
  countryCode: string | null;
  curriculumCode: string | null;
  subjectId: string | null;
  levelCode: string | null;
  languageCode: string | null;
  resourceKind: TutorResourceKind | null;
  status: TutorDeskStatus;
  draftVersionId: string | null;
  draftNumber: number | null;
  draftSha: string | null;
  approvedVersionId: string | null;
  approvedNumber: number | null;
  originalId: string | null;
  originalFilename: string | null;
  originalSha256: string | null;
  originalByteSize: number | null;
  rangeStart: number | null;
  rangeEnd: number | null;
  coverageStart?: number | null;
  coverageEnd?: number | null;
  rangeCount?: number | null;
  uploadedAt?: string | null;
  curriculumFileId: string | null;
  details: "saved" | "unsaved" | "none" | null;
  rowKind: "source" | "batch" | "unused" | null;
  extractedCoverage?: TutorPageCoverage | null;
  draftCoverage?: TutorPageCoverage | null;
  approvedCoverage?: TutorPageCoverage | null;
  fragments?: TutorSourceFragment[];
  mixedStatus?: boolean;
  mixedMetadata?: boolean;
  /** Server-authoritative document badge (086+). */
  documentStatus?: "staged" | "draft" | "approved" | "mixed" | "approved_with_changes" | "withdrawn" | null;
  approvedPageCount?: number | null;
  extractedPageCount?: number | null;
};

function parsePageCoverage(value: unknown): TutorPageCoverage | null {
  const row = record(value);
  if (!row) return null;
  const pages = Array.isArray(row.pages)
    ? row.pages.flatMap((page) => {
      const n = integer(page);
      return n === null ? [] : [n];
    })
    : [];
  const gaps = Array.isArray(row.gaps)
    ? row.gaps.flatMap((gap) => {
      const entry = record(gap);
      const start = entry ? integer(entry.start) : null;
      const end = entry ? integer(entry.end) : null;
      return start !== null && end !== null && end >= start ? [{ start, end }] : [];
    })
    : [];
  const blankPages = Array.isArray(row.blankPages)
    ? row.blankPages.flatMap((page) => {
      const n = integer(page);
      return n === null ? [] : [n];
    })
    : [];
  return {
    start: row.start === null || row.start === undefined ? null : integer(row.start),
    end: row.end === null || row.end === undefined ? null : integer(row.end),
    pages,
    blankPages,
    gaps,
    complete: row.complete === true,
  };
}

function parseFragments(value: unknown): TutorSourceFragment[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    const entry = record(item);
    if (!entry) return [];
    const fragmentStatus = entry.status === null || entry.status === undefined ? null : status(entry.status);
    const details = entry.details === "saved" || entry.details === "unsaved" || entry.details === "none" ? entry.details : null;
    return [{
      originalId: optionalText(entry.originalId),
      sourceId: optionalText(entry.sourceId),
      rangeStart: entry.rangeStart === null || entry.rangeStart === undefined ? null : integer(entry.rangeStart),
      rangeEnd: entry.rangeEnd === null || entry.rangeEnd === undefined ? null : integer(entry.rangeEnd),
      status: fragmentStatus,
      details,
    }];
  });
}

export function parseTutorSourceList(value: unknown): { items: TutorSourceListItem[]; total: number } | null {
  const row = record(value);
  if (!row || !Array.isArray(row.items)) return null;
  const items: TutorSourceListItem[] = [];
  for (const item of row.items) {
    const entry = record(item);
    const itemStatus = entry ? status(entry.status) : null;
    if (!entry || !itemStatus) return null;
    items.push({
      sourceId: optionalText(entry.sourceId),
      documentTitle: optionalText(entry.documentTitle),
      countryCode: optionalText(entry.countryCode),
      curriculumCode: optionalText(entry.curriculumCode),
      subjectId: optionalText(entry.subjectId),
      levelCode: optionalText(entry.levelCode),
      languageCode: optionalText(entry.languageCode),
      resourceKind: entry.resourceKind === null || entry.resourceKind === undefined ? null : kind(entry.resourceKind),
      status: itemStatus,
      draftVersionId: optionalText(entry.draftVersionId),
      draftNumber: entry.draftNumber === null || entry.draftNumber === undefined ? null : integer(entry.draftNumber),
      draftSha: optionalText(entry.draftSha),
      approvedVersionId: optionalText(entry.approvedVersionId),
      approvedNumber: entry.approvedNumber === null || entry.approvedNumber === undefined ? null : integer(entry.approvedNumber),
      originalId: optionalText(entry.originalId),
      originalFilename: optionalText(entry.originalFilename),
      originalSha256: optionalText(entry.originalSha256),
      originalByteSize: entry.originalByteSize === null || entry.originalByteSize === undefined ? null : integer(entry.originalByteSize),
      rangeStart: entry.rangeStart === null || entry.rangeStart === undefined ? null : integer(entry.rangeStart),
      rangeEnd: entry.rangeEnd === null || entry.rangeEnd === undefined ? null : integer(entry.rangeEnd),
      coverageStart: entry.coverageStart === null || entry.coverageStart === undefined
        ? (entry.rangeStart === null || entry.rangeStart === undefined ? null : integer(entry.rangeStart))
        : integer(entry.coverageStart),
      coverageEnd: entry.coverageEnd === null || entry.coverageEnd === undefined
        ? (entry.rangeEnd === null || entry.rangeEnd === undefined ? null : integer(entry.rangeEnd))
        : integer(entry.coverageEnd),
      rangeCount: entry.rangeCount === null || entry.rangeCount === undefined ? null : integer(entry.rangeCount),
      uploadedAt: optionalText(entry.uploadedAt),
      curriculumFileId: optionalText(entry.curriculumFileId),
      details: entry.details === "saved" || entry.details === "unsaved" || entry.details === "none" ? entry.details : null,
      rowKind: entry.rowKind === "source" || entry.rowKind === "batch" || entry.rowKind === "unused" ? entry.rowKind : null,
      extractedCoverage: parsePageCoverage(entry.extractedCoverage),
      draftCoverage: parsePageCoverage(entry.draftCoverage),
      approvedCoverage: parsePageCoverage(entry.approvedCoverage),
      fragments: parseFragments(entry.fragments),
      mixedStatus: entry.mixedStatus === true,
      mixedMetadata: entry.mixedMetadata === true,
      documentStatus: entry.documentStatus === "staged"
        || entry.documentStatus === "draft"
        || entry.documentStatus === "approved"
        || entry.documentStatus === "mixed"
        || entry.documentStatus === "approved_with_changes"
        || entry.documentStatus === "withdrawn"
        ? entry.documentStatus
        : null,
      approvedPageCount: entry.approvedPageCount === null || entry.approvedPageCount === undefined
        ? null
        : integer(entry.approvedPageCount),
      extractedPageCount: entry.extractedPageCount === null || entry.extractedPageCount === undefined
        ? null
        : integer(entry.extractedPageCount),
    });
  }
  const total = integer(row.total);
  return { items, total: total === null ? items.length : total };
}

export function parseTutorOriginal(value: unknown) {
  const row = record(value);
  const originalId = row ? text(row.originalId) : null;
  const filename = row ? text(row.filename) : null;
  const sha = row ? text(row.contentSha256) : null;
  const byteSize = row ? integer(row.byteSize) : null;
  const body = row ? text(row.text) : null;
  if (!row || !originalId || !filename || !sha || byteSize === null || body === null) return null;
  const notes = Array.isArray(row.extractionNotes)
    ? row.extractionNotes.filter((note): note is string => typeof note === "string")
    : [];
  return {
    originalId,
    sourceId: optionalText(row.sourceId),
    filename,
    mimeType: text(row.mimeType) ?? "",
    byteSize,
    sha256: sha,
    text: body,
    extractionNotes: notes,
  };
}

export function parseTutorDeskVersion(value: unknown, original: TutorDeskSnapshot["original"]): TutorDeskSnapshot | null {
  const row = record(value);
  if (!row) return null;
  const sourceId = text(row.sourceId);
  const versionId = text(row.versionId);
  const versionNumber = integer(row.versionNumber);
  const itemStatus = status(row.status);
  const resourceKind = kind(row.resourceKind);
  const loadedRevision = text(row.contentSha256);
  if (!sourceId || !versionId || versionNumber === null || !itemStatus || itemStatus === "staged" || !resourceKind || !loadedRevision) return null;
  if (!Array.isArray(row.sections)) return null;
  const sections = [];
  for (const item of row.sections) {
    const section = record(item);
    const sectionLabel = section ? text(section.sectionLabel) : null;
    const bodyText = section ? text(section.bodyText) : null;
    if (!section || sectionLabel === null || bodyText === null) return null;
    sections.push({
      sectionLabel,
      pageStart: page(section.pageStart),
      pageEnd: page(section.pageEnd),
      bodyText,
    });
  }
  return {
    original,
    sourceId,
    versionId,
    versionNumber,
    approvedNumber: null,
    status: itemStatus,
    loadedRevision,
    countryCode: text(row.countryCode) ?? "",
    curriculumCode: text(row.curriculumCode) ?? "",
    subjectId: text(row.subjectId) ?? "",
    levelCode: text(row.levelCode) ?? "",
    languageCode: text(row.languageCode) ?? "",
    documentTitle: text(row.documentTitle) ?? "",
    resourceKind,
    provenanceLabel: text(row.provenanceLabel) ?? "",
    provenanceNote: text(row.provenanceNote) ?? "",
    sourceUri: text(row.sourceUri) ?? "",
    sections,
    extractionReviewed: true,
  };
}

export function parseTutorWorkspace(value: unknown) {
  if (value === null) return null;
  const row = record(value);
  const workspaceId = row ? text(row.workspaceId) : null;
  const documentTitle = row ? text(row.documentTitle) : null;
  const sha = row ? text(row.contentSha256) : null;
  if (!row || !workspaceId || !documentTitle || !sha || !Array.isArray(row.sections)) return null;
  const sections = [];
  for (const item of row.sections) {
    const section = record(item);
    const bodyText = section ? text(section.bodyText) : null;
    if (!section || bodyText === null) return null;
    sections.push({
      sectionLabel: text(section.sectionLabel) ?? "",
      pageStart: page(section.pageStart),
      pageEnd: page(section.pageEnd),
      bodyText,
    });
  }
  return {
    workspaceId,
    documentTitle,
    subjectId: optionalText(row.subjectId) ?? "",
    resourceKind: row.resourceKind === null || row.resourceKind === undefined ? "" : kind(row.resourceKind) ?? "",
    countryCode: optionalText(row.countryCode) ?? "",
    curriculumCode: optionalText(row.curriculumCode) ?? "",
    levelCode: optionalText(row.levelCode) ?? "",
    languageCode: optionalText(row.languageCode) ?? "",
    provenanceLabel: optionalText(row.provenanceLabel) ?? "",
    provenanceNote: optionalText(row.provenanceNote) ?? "",
    sourceUri: optionalText(row.sourceUri) ?? "",
    contentSha256: sha,
    sections,
    extractionReviewed: row.extractionReviewed === true,
  };
}

export function parseApprovedTutorSections(value: unknown): { documents: TutorKnowledgeDocument[]; omitted: boolean } | null {
  const row = record(value);
  if (!row || !Array.isArray(row.sections) || typeof row.omitted !== "boolean") return null;
  const documents: TutorKnowledgeDocument[] = [];
  for (const item of row.sections) {
    const section = record(item);
    const resourceKind = section ? kind(section.resourceKind) : null;
    if (
      !section ||
      section.status !== "approved" ||
      !resourceKind ||
      !text(section.versionId) ||
      !text(section.sectionId) ||
      !text(section.sourceId) ||
      !text(section.documentTitle) ||
      !text(section.sectionLabel) ||
      !text(section.bodyText) ||
      !text(section.countryCode) ||
      !text(section.curriculumCode) ||
      !text(section.subjectId) ||
      !text(section.levelCode) ||
      !text(section.languageCode) ||
      !text(section.provenanceLabel) ||
      integer(section.versionNumber) === null ||
      integer(section.sectionOrder) === null
    ) {
      return null;
    }
    documents.push({
      versionId: text(section.versionId)!,
      sectionId: text(section.sectionId)!,
      sourceId: text(section.sourceId)!,
      documentTitle: text(section.documentTitle)!,
      resourceKind,
      sectionLabel: text(section.sectionLabel)!,
      sectionOrder: integer(section.sectionOrder)!,
      pageStart: page(section.pageStart),
      pageEnd: page(section.pageEnd),
      countryCode: text(section.countryCode)!,
      curriculumCode: text(section.curriculumCode)!,
      subjectId: text(section.subjectId)!,
      levelCode: text(section.levelCode)!,
      languageCode: text(section.languageCode)!,
      versionNumber: integer(section.versionNumber)!,
      provenanceLabel: text(section.provenanceLabel)!,
      status: "approved",
      bodyText: text(section.bodyText)!,
    });
  }
  return { documents, omitted: row.omitted };
}
