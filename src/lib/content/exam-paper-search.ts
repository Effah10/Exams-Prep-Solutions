/**
 * Shared catalogue search for admin exam papers and student exams.
 * Tokens must all match somewhere across the searchable fields (any order).
 */

export const EXAM_PAPER_PAGE_SIZE = 25;

export function tokenizeExamPaperSearch(query: string): string[] {
  return query
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean)
    .slice(0, 12);
}

export type ExamPaperSearchable = {
  subjectName?: string | null;
  title?: string | null;
  year?: number | null;
  paperType?: string | null;
  paperNumber?: string | null;
  examBody?: string | null;
  examination?: string | null;
  session?: string | null;
};

const SESSION_SEARCH_TERMS: Record<string, string> = {
  may_june: "may/june may june mayjune",
  nov_dec: "nov/dec nov dec november december novdec",
  custom: "custom",
};

/** Build a single haystack so tokens can match across fields in any order. */
export function examPaperSearchHaystack(paper: ExamPaperSearchable): string {
  return [
    paper.subjectName,
    paper.title,
    paper.year != null ? String(paper.year) : "",
    paper.paperType,
    paper.paperNumber,
    paper.examBody,
    paper.examination,
    paper.session ? SESSION_SEARCH_TERMS[paper.session] : "",
  ]
    .filter((part) => part != null && String(part).trim() !== "")
    .join(" ")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

export function examPaperMatchesSearch(paper: ExamPaperSearchable, query: string): boolean {
  const tokens = tokenizeExamPaperSearch(query);
  if (tokens.length === 0) return true;
  const haystack = examPaperSearchHaystack(paper);
  return tokens.every((token) => haystack.includes(token));
}

export function filterExamPapersBySearch<T extends ExamPaperSearchable>(
  papers: readonly T[],
  query: string,
): T[] {
  const tokens = tokenizeExamPaperSearch(query);
  if (tokens.length === 0) return [...papers];
  return papers.filter((paper) => {
    const haystack = examPaperSearchHaystack(paper);
    return tokens.every((token) => haystack.includes(token));
  });
}

/** Page links for a numbered pager: first, last and the current neighbourhood, gaps as "gap". */
export function pageLinks(current: number, totalPages: number): Array<number | "gap"> {
  if (totalPages <= 7) return Array.from({ length: totalPages }, (_, index) => index + 1);
  const pages = new Set([1, totalPages, current - 1, current, current + 1]);
  if (current <= 3) [2, 3, 4].forEach((page) => pages.add(page));
  if (current >= totalPages - 2) [totalPages - 3, totalPages - 2, totalPages - 1].forEach((page) => pages.add(page));
  const sorted = [...pages].filter((page) => page >= 1 && page <= totalPages).sort((a, b) => a - b);
  const links: Array<number | "gap"> = [];
  sorted.forEach((page, index) => {
    if (index > 0 && page - sorted[index - 1] > 1) links.push(page - sorted[index - 1] === 2 ? page - 1 : "gap");
    links.push(page);
  });
  return links;
}

export function paginateItems<T>(
  items: readonly T[],
  page: number,
  pageSize = EXAM_PAPER_PAGE_SIZE,
): { page: number; total: number; totalPages: number; items: T[] } {
  const total = items.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Number.isFinite(page) && page > 0 ? Math.min(Math.floor(page), totalPages) : 1;
  const start = (safePage - 1) * pageSize;
  return {
    page: safePage,
    total,
    totalPages,
    items: items.slice(start, start + pageSize),
  };
}
