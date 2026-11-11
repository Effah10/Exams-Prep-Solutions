import { TUTOR_MAX_PDF_PAGES } from "./limits.ts";

export type TutorCurriculumSpan = { start: number; end: number; sourceId?: string | null };

export type TutorCurriculumContinuation = {
  fileId: string;
  filename: string;
  pageCount: number;
  rangeStart: number;
  rangeEnd: number;
  ranges: TutorCurriculumSpan[];
};

function pageCovered(ranges: readonly TutorCurriculumSpan[], page: number) {
  return ranges.some((range) => page >= range.start && page <= range.end);
}

/** True when every page from 1..pageCount sits in at least one extracted span. */
export function curriculumExtractionComplete(pageCount: number, ranges: readonly TutorCurriculumSpan[]) {
  if (!Number.isInteger(pageCount) || pageCount < 1 || pageCount > 400) return false;
  if (ranges.length < 1) return false;
  for (let page = 1; page <= pageCount; page += 1) {
    if (!pageCovered(ranges, page)) return false;
  }
  return true;
}

/** Contiguous missing page spans across the whole document. */
export function curriculumExtractionGaps(pageCount: number, ranges: readonly TutorCurriculumSpan[]) {
  const gaps: TutorCurriculumSpan[] = [];
  if (!Number.isInteger(pageCount) || pageCount < 1) return gaps;
  let gapStart: number | null = null;
  for (let page = 1; page <= pageCount; page += 1) {
    const covered = pageCovered(ranges, page);
    if (!covered && gapStart === null) gapStart = page;
    if (covered && gapStart !== null) {
      gaps.push({ start: gapStart, end: page - 1 });
      gapStart = null;
    }
  }
  if (gapStart !== null) gaps.push({ start: gapStart, end: pageCount });
  return gaps;
}

/**
 * Split a requested page scope into safe extraction batches of at most TUTOR_MAX_PDF_PAGES,
 * skipping pages already extracted. Used for “entire document” and custom wide scopes.
 */
export function curriculumExtractionBatches(
  pageCount: number,
  ranges: readonly TutorCurriculumSpan[],
  scope: TutorCurriculumSpan | null = null,
): TutorCurriculumSpan[] {
  if (!Number.isInteger(pageCount) || pageCount < 1 || pageCount > 400) return [];
  const from = scope && Number.isInteger(scope.start) ? Math.max(1, scope.start) : 1;
  const to = scope && Number.isInteger(scope.end) ? Math.min(pageCount, scope.end) : pageCount;
  if (to < from) return [];
  const batches: TutorCurriculumSpan[] = [];
  let cursor = from;
  while (cursor <= to) {
    while (cursor <= to && pageCovered(ranges, cursor)) cursor += 1;
    if (cursor > to) break;
    let end = cursor;
    while (end - cursor + 1 < TUTOR_MAX_PDF_PAGES && end < to && !pageCovered(ranges, end + 1)) end += 1;
    batches.push({ start: cursor, end });
    cursor = end + 1;
  }
  return batches;
}

/** The next free span of at most 40 pages. Search starts after `after`, then from page 1. */
export function curriculumRangeChoice(pageCount: number, ranges: readonly TutorCurriculumSpan[], after: number | null): TutorCurriculumSpan | null {
  if (!Number.isInteger(pageCount) || pageCount < 1 || pageCount > 400) return null;
  const origin = after !== null && Number.isInteger(after) && after >= 1 && after < pageCount ? after + 1 : 1;
  let start = 0;
  for (let step = 0; step < pageCount; step += 1) {
    const page = ((origin - 1 + step) % pageCount) + 1;
    if (!pageCovered(ranges, page)) {
      start = page;
      break;
    }
  }
  if (start === 0) return null;
  let end = start;
  while (end - start + 1 < TUTOR_MAX_PDF_PAGES && end < pageCount && !pageCovered(ranges, end + 1)) end += 1;
  return { start, end };
}

/** Bounds check for a requested extraction scope (may be wider than one batch). */
export function curriculumScopeProblem(pageCount: number, start: number, end: number): "invalid" | null {
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < start || end > pageCount) return "invalid";
  return null;
}

/** A chosen single-batch span is refused before extraction when it cannot be a new batch of this file. */
export function curriculumRangeProblem(pageCount: number, ranges: readonly TutorCurriculumSpan[], start: number, end: number): "invalid" | "range" | "duplicate" | null {
  const scope = curriculumScopeProblem(pageCount, start, end);
  if (scope) return scope;
  if (end - start + 1 > TUTOR_MAX_PDF_PAGES) return "range";
  if (ranges.some((range) => start <= range.end && end >= range.start)) return "duplicate";
  return null;
}

/** True when a typed page reference is not inside the original batch that can be previewed. */
export function tutorSectionOutsideBatch(
  range: TutorCurriculumSpan | null,
  section: { pageStart: number | null | "bad"; pageEnd: number | null | "bad" },
) {
  if (!range) return false;
  const start = section.pageStart;
  const end = section.pageEnd === null || section.pageEnd === undefined ? start : section.pageEnd;
  if (start === "bad" || end === "bad" || start === null || end === null) return false;
  return start < range.start || end > range.end || end < start;
}

/**
 * True when any page of the section is not present in the authorised extracted
 * spans. Checks page-by-page — a hole between min and max still fails.
 */
export function tutorSectionOutsideExtractedCoverage(
  ranges: readonly TutorCurriculumSpan[],
  section: { pageStart: number | null | "bad"; pageEnd: number | null | "bad" },
) {
  if (ranges.length < 1) return false;
  const start = section.pageStart;
  const end = section.pageEnd === null || section.pageEnd === undefined ? start : section.pageEnd;
  if (start === "bad" || end === "bad" || start === null || end === null) return false;
  if (end < start) return true;
  for (let page = start; page <= end; page += 1) {
    if (!pageCovered(ranges, page)) return true;
  }
  return false;
}

/** Multi-range curriculum PDFs use document coverage; a lone batch stays fragment-strict. */
export function tutorCurriculumUsesDocumentCoverage(continuation: Pick<TutorCurriculumContinuation, "ranges"> | null | undefined) {
  return Boolean(continuation && continuation.ranges.length > 1);
}

/** Section pages refused for the active save mode (fragment vs consolidated document). */
export function tutorSectionOutsideAuthorizedPages(
  continuation: TutorCurriculumContinuation | null | undefined,
  section: { pageStart: number | null | "bad"; pageEnd: number | null | "bad" },
  mode: "fragment" | "document" = "fragment",
) {
  if (!continuation) return false;
  // Explicit fragment mode stays strict even when the PDF has sibling ranges.
  if (mode === "document") {
    return tutorSectionOutsideExtractedCoverage(continuation.ranges, section);
  }
  return tutorSectionOutsideBatch(
    { start: continuation.rangeStart, end: continuation.rangeEnd },
    section,
  );
}

function span(value: unknown): TutorCurriculumSpan | null {
  const row = value && typeof value === "object" ? value as { rangeStart?: unknown; rangeEnd?: unknown; start?: unknown; end?: unknown; sourceId?: unknown } : null;
  const start = typeof row?.rangeStart === "number" ? row.rangeStart : row?.start;
  const end = typeof row?.rangeEnd === "number" ? row.rangeEnd : row?.end;
  if (typeof start !== "number" || typeof end !== "number" || !Number.isInteger(start) || !Number.isInteger(end)) return null;
  return { start, end, sourceId: typeof row?.sourceId === "string" ? row.sourceId : null };
}

export function parseTutorCurriculumRanges(value: unknown): { fileId: string; filename: string; pageCount: number; ranges: TutorCurriculumSpan[] } | null {
  const row = value && typeof value === "object" ? value as { fileId?: unknown; filename?: unknown; pageCount?: unknown; ranges?: unknown } : null;
  if (!row || typeof row.fileId !== "string" || typeof row.filename !== "string" || typeof row.pageCount !== "number" || !Array.isArray(row.ranges)) return null;
  const ranges = row.ranges.map(span).filter((item): item is TutorCurriculumSpan => item !== null);
  return { fileId: row.fileId, filename: row.filename, pageCount: row.pageCount, ranges };
}

export function parseTutorCurriculumBatch(value: unknown): TutorCurriculumContinuation | null {
  const listed = parseTutorCurriculumRanges(value);
  const row = value && typeof value === "object" ? value as { rangeStart?: unknown; rangeEnd?: unknown } : null;
  if (!listed || typeof row?.rangeStart !== "number" || typeof row.rangeEnd !== "number") return null;
  return { ...listed, rangeStart: row.rangeStart, rangeEnd: row.rangeEnd };
}
