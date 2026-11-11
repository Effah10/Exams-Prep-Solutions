/** Review-list helpers for extracted sections plus unresolved empty / confirmed blank pages. */

export type TutorReviewSectionRef = {
  key: string;
  pageStart: number | null;
  pageEnd: number | null;
};

export type TutorReviewEntry =
  | { kind: "section"; key: string; pageStart: number | null; pageEnd: number | null }
  | { kind: "empty"; page: number; key: string }
  | { kind: "blank"; page: number; key: string };

export function tutorEmptyPageDomId(page: number) {
  return `tutor-empty-page-${page}`;
}

export function tutorBlankPageDomId(page: number) {
  return `tutor-blank-page-${page}`;
}

/** Merge text sections with unresolved empty pages and confirmed blanks, ordered by page. */
export function tutorReviewTimeline(
  sections: readonly TutorReviewSectionRef[],
  emptyPages: readonly number[],
  blankPages: readonly number[],
): TutorReviewEntry[] {
  const sectionPages = new Set<number>();
  for (const section of sections) {
    if (typeof section.pageStart !== "number" || typeof section.pageEnd !== "number") continue;
    for (let page = section.pageStart; page <= section.pageEnd; page += 1) sectionPages.add(page);
  }
  const blank = [...new Set(blankPages.filter((page) => Number.isInteger(page) && page > 0))].sort((a, b) => a - b);
  const blankSet = new Set(blank);
  const empty = [...new Set(emptyPages.filter((page) => Number.isInteger(page) && page > 0 && !blankSet.has(page) && !sectionPages.has(page)))]
    .sort((a, b) => a - b);

  type Mark = { page: number; entry: TutorReviewEntry; order: number };
  const marks: Mark[] = [];
  for (const [index, section] of sections.entries()) {
    const page = typeof section.pageStart === "number" ? section.pageStart : Number.MAX_SAFE_INTEGER;
    marks.push({
      page,
      order: index,
      entry: { kind: "section", key: section.key, pageStart: section.pageStart, pageEnd: section.pageEnd },
    });
  }
  for (const page of empty) {
    marks.push({ page, order: -1, entry: { kind: "empty", page, key: tutorEmptyPageDomId(page) } });
  }
  for (const page of blank) {
    marks.push({ page, order: -2, entry: { kind: "blank", page, key: tutorBlankPageDomId(page) } });
  }
  marks.sort((a, b) => a.page - b.page || a.order - b.order);
  return marks.map((mark) => mark.entry);
}

export function tutorJumpTarget(
  page: number,
  sections: readonly TutorReviewSectionRef[],
  emptyPages: readonly number[],
  blankPages: readonly number[],
): { kind: "section" | "empty" | "blank"; key: string; domId: string } | { kind: "missing"; reason: "invalid" | "absent" } {
  if (!Number.isInteger(page) || page < 1) return { kind: "missing", reason: "invalid" };
  const section = sections.find((row) => {
    const start = row.pageStart;
    const end = row.pageEnd ?? start;
    return typeof start === "number" && typeof end === "number" && page >= start && page <= end;
  });
  if (section) return { kind: "section", key: section.key, domId: `tutor-section-${section.key}` };
  if (blankPages.includes(page)) {
    return { kind: "blank", key: tutorBlankPageDomId(page), domId: tutorBlankPageDomId(page) };
  }
  if (emptyPages.includes(page)) {
    return { kind: "empty", key: tutorEmptyPageDomId(page), domId: tutorEmptyPageDomId(page) };
  }
  return { kind: "missing", reason: "absent" };
}
