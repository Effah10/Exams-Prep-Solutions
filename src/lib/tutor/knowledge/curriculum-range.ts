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

/** The next free span of at most 40 pages. Search starts after `after`, then from page 1. */
export function curriculumRangeChoice(pageCount: number, ranges: readonly TutorCurriculumSpan[], after: number | null): TutorCurriculumSpan | null {
  if (!Number.isInteger(pageCount) || pageCount < 1 || pageCount > 400) return null;
  const covered = (page: number) => ranges.some((range) => page >= range.start && page <= range.end);
  const origin = after !== null && Number.isInteger(after) && after >= 1 && after < pageCount ? after + 1 : 1;
  let start = 0;
  for (let step = 0; step < pageCount; step += 1) {
    const page = ((origin - 1 + step) % pageCount) + 1;
    if (!covered(page)) {
      start = page;
      break;
    }
  }
  if (start === 0) return null;
  let end = start;
  while (end - start + 1 < TUTOR_MAX_PDF_PAGES && end < pageCount && !covered(end + 1)) end += 1;
  return { start, end };
}

/** A chosen span is refused before extraction when it cannot be a new batch of this file. */
export function curriculumRangeProblem(pageCount: number, ranges: readonly TutorCurriculumSpan[], start: number, end: number): "invalid" | "range" | "duplicate" | null {
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < start || end > pageCount) return "invalid";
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
