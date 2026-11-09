import { tutorBulkPendingRange, type TutorBulkImportItem } from "./bulk-import.ts";
import { curriculumExtractionBatches } from "./curriculum-range.ts";
import { TUTOR_MAX_CURRICULUM_PAGES, TUTOR_MAX_PDF_PAGES } from "./limits.ts";

export type TutorBulkExtractRange = { start: number; end: number };

function coveredRanges(
  item: Pick<TutorBulkImportItem, "extractedPageStart" | "extractedPageEnd">,
): { start: number; end: number }[] {
  if (
    typeof item.extractedPageStart === "number"
    && typeof item.extractedPageEnd === "number"
    && item.extractedPageStart >= 1
    && item.extractedPageEnd >= item.extractedPageStart
  ) {
    return [{ start: item.extractedPageStart, end: item.extractedPageEnd }];
  }
  if (typeof item.extractedPageEnd === "number" && item.extractedPageEnd >= 1) {
    return [{ start: 1, end: item.extractedPageEnd }];
  }
  return [];
}

/** Next bounded range for a partial document. Never exceeds TUTOR_MAX_PDF_PAGES. */
export function tutorBulkNextExtractRange(
  item: Pick<TutorBulkImportItem, "pageCount" | "extractedPageStart" | "extractedPageEnd" | "pendingPageStart" | "pendingPageEnd">,
): TutorBulkExtractRange | null {
  const total = item.pageCount;
  if (typeof total !== "number" || !Number.isInteger(total) || total < 1) return null;
  if (total > TUTOR_MAX_CURRICULUM_PAGES) return null;
  const extractedEnd = typeof item.extractedPageEnd === "number" && Number.isInteger(item.extractedPageEnd)
    ? item.extractedPageEnd
    : 0;
  if (extractedEnd >= total) return null;
  if (
    typeof item.pendingPageStart === "number"
    && typeof item.pendingPageEnd === "number"
    && item.pendingPageStart > extractedEnd
    && item.pendingPageEnd >= item.pendingPageStart
    && item.pendingPageEnd - item.pendingPageStart + 1 <= TUTOR_MAX_PDF_PAGES
    && item.pendingPageEnd <= total
  ) {
    return { start: item.pendingPageStart, end: item.pendingPageEnd };
  }
  return curriculumExtractionBatches(total, coveredRanges(item))[0] ?? null;
}

export function tutorBulkExtractProgressLabel(extractedPages: number, totalPages: number) {
  return { extractedPages, totalPages };
}

/** Merge server coverage after one successful bounded range. */
export function tutorBulkCoverageAfterRange(
  item: Pick<TutorBulkImportItem, "pageCount" | "extractedPageStart" | "curriculumFileId" | "originalId" | "sourceId">,
  range: TutorBulkExtractRange,
  originalId: string | null,
) {
  const pageCount = item.pageCount;
  const extractedEnd = range.end;
  const pending = typeof pageCount === "number" ? tutorBulkPendingRange(pageCount, extractedEnd) : null;
  return {
    originalId: originalId ?? item.originalId,
    curriculumFileId: item.curriculumFileId,
    sourceId: item.sourceId,
    extractedPageStart: item.extractedPageStart ?? range.start,
    extractedPageEnd: extractedEnd,
    pendingPageStart: pending?.start ?? null,
    pendingPageEnd: pending?.end ?? null,
    status: (pending ? "incomplete" : "staged") as "incomplete" | "staged",
    progress: 100,
    errorCode: null as null,
  };
}

export function tutorBulkCanExtractRemaining(
  item: Pick<TutorBulkImportItem, "curriculumFileId" | "pageCount" | "extractedPageStart" | "extractedPageEnd" | "pendingPageStart" | "pendingPageEnd" | "status">,
) {
  if (!item.curriculumFileId) return false;
  if (typeof item.pageCount === "number" && item.pageCount > TUTOR_MAX_CURRICULUM_PAGES) return false;
  return tutorBulkNextExtractRange(item) != null;
}

/** Documents that exceed the supported curriculum page cap cannot be finished in-app. */
export function tutorBulkExtractUnsupportedReason(
  item: Pick<TutorBulkImportItem, "pageCount">,
): "too_many_pages" | null {
  if (typeof item.pageCount === "number" && item.pageCount > TUTOR_MAX_CURRICULUM_PAGES) return "too_many_pages";
  return null;
}
