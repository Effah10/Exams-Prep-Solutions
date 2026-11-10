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

/** Authoritative list/editor badge states for one logical curriculum document. */
export type TutorDocumentDisplayStatus =
  | "staged"
  | "draft"
  | "approved"
  | "mixed"
  | "approved_with_changes"
  | "withdrawn"
  | "approving";

export type TutorDocumentSummary = {
  displayStatus: TutorDocumentDisplayStatus;
  extractedCount: number;
  approvedCount: number;
  awaitingCount: number;
  fullyApproved: boolean;
  extractionComplete: boolean;
};

export function tutorApprovedPageCount(item: Pick<TutorSourceListItem, "approvedCoverage" | "approvedPageCount">) {
  if (typeof item.approvedPageCount === "number" && Number.isInteger(item.approvedPageCount) && item.approvedPageCount >= 0) {
    return item.approvedPageCount;
  }
  const pages = item.approvedCoverage?.pages;
  if (Array.isArray(pages) && pages.length > 0) return pages.length;
  const start = item.approvedCoverage?.start;
  const end = item.approvedCoverage?.end;
  if (typeof start === "number" && typeof end === "number" && end >= start) return end - start + 1;
  return 0;
}

export function tutorExtractedPageCount(item: Pick<TutorSourceListItem, "extractedCoverage" | "extractedPageCount" | "coverageStart" | "coverageEnd" | "rangeStart" | "rangeEnd">) {
  if (typeof item.extractedPageCount === "number" && Number.isInteger(item.extractedPageCount) && item.extractedPageCount >= 0) {
    return item.extractedPageCount;
  }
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
  const extracted = tutorExtractedPageCount(item);
  const approved = tutorApprovedPageCount(item);
  if (approved < 1) return false;
  if (item.draftVersionId) return false;
  if (extracted > 0) {
    return approved >= extracted && item.extractedCoverage?.complete !== false;
  }
  return item.status === "approved" && item.mixedStatus !== true;
}

export function tutorDocumentDisplayStatus(item: TutorSourceListItem): TutorDocumentDisplayStatus {
  if (item.documentStatus === "staged" || item.documentStatus === "draft" || item.documentStatus === "approved"
    || item.documentStatus === "mixed" || item.documentStatus === "approved_with_changes" || item.documentStatus === "withdrawn") {
    // Prefer server documentStatus when present, but never trust mixed with zero approved pages.
    if (item.documentStatus === "mixed" && tutorApprovedPageCount(item) < 1) {
      return item.status === "draft" ? "draft" : "staged";
    }
    return item.documentStatus;
  }
  if (item.status === "withdrawn") return "withdrawn";
  const approved = tutorApprovedPageCount(item);
  const awaiting = tutorAwaitingReviewPageCount(item);
  if (approved < 1) {
    if (item.status === "draft" || item.status === "staged") return item.status;
    return "staged";
  }
  if (awaiting > 0) return "mixed";
  if (item.draftVersionId) return "approved_with_changes";
  if (tutorDocumentFullyApproved(item) || item.status === "approved") return "approved";
  if (item.status === "draft") return "draft";
  return "staged";
}

export function tutorDocumentSummary(item: TutorSourceListItem): TutorDocumentSummary {
  const extractedCount = tutorExtractedPageCount(item);
  const approvedCount = tutorApprovedPageCount(item);
  const awaitingCount = tutorAwaitingReviewPageCount(item);
  const fullyApproved = tutorDocumentFullyApproved(item);
  const extractionComplete = item.extractedCoverage?.complete === true
    || (extractedCount > 0 && awaitingCount === 0 && approvedCount >= extractedCount && !item.extractedCoverage?.gaps?.length);
  return {
    displayStatus: tutorDocumentDisplayStatus(item),
    extractedCount,
    approvedCount,
    awaitingCount,
    fullyApproved,
    extractionComplete: Boolean(extractionComplete || item.extractedCoverage?.complete),
  };
}

/** Documents that still need review/approval (including correction drafts over an approved predecessor). */
export function tutorDocumentAwaitingReview(item: TutorSourceListItem) {
  if (item.rowKind === "unused" || item.rowKind === "batch") return false;
  const summary = tutorDocumentSummary(item);
  if (summary.fullyApproved && summary.displayStatus === "approved") return false;
  if (summary.displayStatus === "approved_with_changes") return true;
  if (summary.displayStatus === "mixed") return true;
  if (item.status === "staged") return true;
  if (item.status === "draft" && item.draftVersionId && item.draftSha) return true;
  if (item.mixedStatus && summary.approvedCount > 0) return true;
  if (summary.awaitingCount > 0) return true;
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

/**
 * Prefer a draft/staged fragment source for “Review and approve” so the editor opens
 * reviewable content, not only an already-approved lead fragment.
 */
export function tutorDocumentReviewSourceId(item: TutorSourceListItem): string | null {
  const fragments = item.fragments ?? [];
  const draft = fragments.find((fragment) => fragment.status === "draft" && fragment.sourceId && UUID.test(fragment.sourceId));
  if (draft?.sourceId) return draft.sourceId;
  const stagedLinked = fragments.find((fragment) => fragment.status === "staged" && fragment.sourceId && UUID.test(fragment.sourceId));
  if (stagedLinked?.sourceId) return stagedLinked.sourceId;
  if (item.sourceId && UUID.test(item.sourceId)) return item.sourceId;
  return null;
}
