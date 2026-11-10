/**
 * Shared readiness helpers for document-level tutor approval (list, editor, bulk).
 */

import type { TutorSourceListItem } from "./desk-parse.ts";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SHA = /^[a-f0-9]{64}$/;

export type TutorDocumentApproveTarget = {
  sourceId: string;
  curriculumFileId: string | null;
  versionId: string;
  expectedRevision: string;
  documentTitle: string;
  draftNumber: number | null;
  awaitingReview: boolean;
  preparedScope?: {
    sectionCount: number | null;
    pageStart: number | null;
    pageEnd: number | null;
  } | null;
};

export function tutorApprovedPageCount(item: Pick<TutorSourceListItem, "approvedCoverage">) {
  const pages = item.approvedCoverage?.pages;
  if (Array.isArray(pages) && pages.length > 0) return pages.length;
  const start = item.approvedCoverage?.start;
  const end = item.approvedCoverage?.end;
  if (typeof start === "number" && typeof end === "number" && end >= start) return end - start + 1;
  return 0;
}

export function tutorExtractedPageCount(item: Pick<TutorSourceListItem, "extractedCoverage" | "coverageStart" | "coverageEnd" | "rangeStart" | "rangeEnd">) {
  const pages = item.extractedCoverage?.pages;
  if (Array.isArray(pages) && pages.length > 0) return pages.length;
  const start = item.extractedCoverage?.start ?? item.coverageStart ?? item.rangeStart;
  const end = item.extractedCoverage?.end ?? item.coverageEnd ?? item.rangeEnd;
  if (typeof start === "number" && typeof end === "number" && end >= start) {
    const gaps = item.extractedCoverage?.gaps ?? [];
    const gapPages = gaps.reduce((sum, gap) => sum + (gap.end - gap.start + 1), 0);
    return Math.max(0, end - start + 1 - gapPages);
  }
  return 0;
}

/** Pages extracted but not in the live approved coverage. */
export function tutorAwaitingReviewPageCount(item: TutorSourceListItem) {
  const extracted = tutorExtractedPageCount(item);
  const approved = tutorApprovedPageCount(item);
  if (extracted < 1) return item.status === "draft" || item.status === "staged" ? 1 : 0;
  return Math.max(0, extracted - approved);
}

export function tutorDocumentFullyApproved(item: TutorSourceListItem) {
  if (item.status === "approved" && !item.draftVersionId && item.mixedStatus !== true) {
    const extracted = tutorExtractedPageCount(item);
    const approved = tutorApprovedPageCount(item);
    if (extracted > 0) return approved >= extracted && item.extractedCoverage?.complete !== false;
    return true;
  }
  return false;
}

/** Documents that still need review/approval (including correction drafts over an approved predecessor). */
export function tutorDocumentAwaitingReview(item: TutorSourceListItem) {
  if (item.rowKind === "unused" || item.rowKind === "batch") return false;
  if (tutorDocumentFullyApproved(item)) return false;
  if (item.status === "staged") return true;
  if (item.status === "draft" && item.draftVersionId && item.draftSha) return true;
  if (item.mixedStatus) return true;
  if (tutorAwaitingReviewPageCount(item) > 0) return true;
  return false;
}

/** Eligible for the shared prepare→approve workflow from the list. */
export function tutorDocumentApproveEligible(item: TutorSourceListItem) {
  if (!tutorDocumentAwaitingReview(item)) return false;
  if (!item.sourceId || !UUID.test(item.sourceId)) return false;
  // Prefer a saved draft revision; preparation can still create/repair when only curriculum id is known.
  if (item.draftVersionId && item.draftSha) {
    return UUID.test(item.draftVersionId) && SHA.test(item.draftSha);
  }
  return Boolean(item.curriculumFileId && UUID.test(item.curriculumFileId));
}

export function tutorDocumentApproveTarget(item: TutorSourceListItem): TutorDocumentApproveTarget | null {
  if (!tutorDocumentApproveEligible(item)) return null;
  if (!item.sourceId) return null;
  return {
    sourceId: item.sourceId,
    curriculumFileId: item.curriculumFileId,
    versionId: item.draftVersionId ?? item.approvedVersionId ?? item.sourceId,
    expectedRevision: item.draftSha ?? "",
    documentTitle: item.documentTitle?.trim() || item.originalFilename?.trim() || "Untitled source",
    draftNumber: item.draftNumber,
    awaitingReview: true,
  };
}

export function tutorDocumentApproveSelectionKey(target: Pick<TutorDocumentApproveTarget, "sourceId" | "versionId" | "expectedRevision">) {
  return `${target.sourceId}:${target.versionId}:${target.expectedRevision || "prepare"}`;
}
