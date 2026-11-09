import {
  tutorBulkImportExtractionAttention,
  tutorBulkImportExtractionCoverage,
  tutorBulkImportIsActive,
  tutorBulkImportIsClearable,
  type TutorBulkImportItem,
} from "./bulk-import.ts";
import { tutorBulkReviewNeedsAttention, type TutorBulkReviewFields } from "./bulk-import-review.ts";

export type TutorBulkWorkspaceTab = "queue" | "review" | "completed";

export const TUTOR_BULK_REVIEW_PAGE_SIZE = 15;

export type TutorBulkStatusBadge = {
  key: "subject_required" | "confirm_kind" | "pages_remaining" | "extraction_incomplete" | "unverified" | "ready" | "approved" | "failed" | "conflict" | "not_tutor_enabled";
  tone: "amber" | "red" | "green" | "muted";
  remaining?: number;
};

export function tutorBulkWorkspaceTabForItem(item: TutorBulkImportItem): TutorBulkWorkspaceTab {
  if (item.approved) return "completed";
  if (tutorBulkImportIsActive(item) || item.status === "queued" || item.status === "failed" || item.status === "cancelled") {
    return "queue";
  }
  if (item.status === "staged" || item.status === "incomplete" || item.status === "duplicate") return "review";
  return "queue";
}

export function partitionTutorBulkWorkspace(items: readonly TutorBulkImportItem[]) {
  const queue: TutorBulkImportItem[] = [];
  const review: TutorBulkImportItem[] = [];
  const completed: TutorBulkImportItem[] = [];
  for (const item of items) {
    const tab = tutorBulkWorkspaceTabForItem(item);
    if (tab === "completed") completed.push(item);
    else if (tab === "review") review.push(item);
    else queue.push(item);
  }
  return { queue, review, completed };
}

export function tutorBulkItemBadges(
  item: TutorBulkImportItem,
  review: TutorBulkReviewFields | undefined,
): TutorBulkStatusBadge[] {
  if (item.approved) return [{ key: "approved", tone: "green" }];
  if (item.status === "failed") return [{ key: "failed", tone: "red" }];

  const badges: TutorBulkStatusBadge[] = [];
  const coverage = tutorBulkImportExtractionCoverage(item);
  const extraction = tutorBulkImportExtractionAttention(item);
  if (extraction === "partial") {
    const remaining = coverage.remainingPages ?? 0;
    badges.push(
      remaining > 0
        ? { key: "pages_remaining", tone: "amber", remaining }
        : { key: "extraction_incomplete", tone: "amber" },
    );
  } else if (extraction === "unverified") {
    badges.push({ key: "unverified", tone: "amber" });
  }
  if (!review) {
    badges.push({ key: "ready", tone: "muted" });
    return badges;
  }
  if (review.subjectMapping === "conflict") badges.push({ key: "conflict", tone: "amber" });
  else if (review.subjectMapping === "not_tutor_enabled") badges.push({ key: "not_tutor_enabled", tone: "amber" });
  else if (!review.subjectId || review.subjectMapping === "missing" || review.subjectMapping === "unsupported" || review.subjectMapping === "unmatched") {
    badges.push({ key: "subject_required", tone: "amber" });
  }
  // Low-confidence suggestions keep Confirm type until an explicit choice or successful save.
  if (!review.resourceKind || (review.kindConfidence === "low" && !review.confirmed)) {
    badges.push({ key: "confirm_kind", tone: "amber" });
  }
  if (badges.length === 0 && !tutorBulkReviewNeedsAttention(review)) {
    badges.push({ key: "ready", tone: "green" });
  } else if (badges.length === 0) {
    badges.push({ key: "ready", tone: "muted" });
  }
  return badges;
}

export function filterTutorBulkReviewItems(
  items: readonly TutorBulkImportItem[],
  reviews: Record<string, TutorBulkReviewFields>,
  input: {
    search: string;
    subjectId: string;
    status: "all" | "ready" | "attention" | "incomplete";
  },
) {
  const needle = input.search.trim().toLocaleLowerCase();
  return items.filter((item) => {
    const review = reviews[item.localId];
    if (needle) {
      const hay = `${item.filename}\n${review?.documentTitle ?? ""}`.toLocaleLowerCase();
      if (!hay.includes(needle)) return false;
    }
    if (input.subjectId && review?.subjectId !== input.subjectId) return false;
    const extraction = tutorBulkImportExtractionAttention(item);
    if (input.status === "incomplete" && !extraction) return false;
    if (input.status === "ready" && (!review || tutorBulkReviewNeedsAttention(review) || extraction)) return false;
    if (input.status === "attention") {
      const needs = Boolean(extraction || (review && tutorBulkReviewNeedsAttention(review)));
      if (!needs) return false;
    }
    return true;
  });
}

export function paginateTutorBulkItems<T>(items: readonly T[], page: number, pageSize = TUTOR_BULK_REVIEW_PAGE_SIZE) {
  const total = items.length;
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(Math.max(page, 1), pageCount);
  const start = (safePage - 1) * pageSize;
  return {
    page: safePage,
    pageCount,
    total,
    slice: items.slice(start, start + pageSize),
  };
}

export function tutorBulkCoverageSummary(item: TutorBulkImportItem) {
  return tutorBulkImportExtractionCoverage(item);
}

export function tutorBulkClearableSelection(
  items: readonly TutorBulkImportItem[],
  selected: Record<string, true>,
) {
  return items.filter((item) => selected[item.localId] && tutorBulkImportIsClearable(item));
}
