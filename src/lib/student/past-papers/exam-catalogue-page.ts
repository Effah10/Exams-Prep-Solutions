import { filterExamPapersBySearch } from "../../content/exam-paper-search.ts";
import {
  buildExamCatalogueEntries,
  type CatalogueEntry,
  type ConfirmedExamGroup,
  type StaffFullExamPair,
  type StudentExamPaperWithMatch,
} from "./full-exam-pairing.ts";

export const EXAM_CATALOGUE_PAGE_SIZE = 12;
/** "unspecified" filters legacy papers whose session was never confirmed; it is never stored. */
export const EXAM_CATALOGUE_SESSIONS = ["may_june", "nov_dec", "custom", "unspecified"] as const;
export const EXAM_CATALOGUE_SORTS = ["published", "year", "subject"] as const;
export const EXAM_CATALOGUE_DIRECTIONS = ["asc", "desc"] as const;
/** Card formats students see. A mixed paper and an Objective + Theory pair are both a Full exam. */
export const EXAM_CATALOGUE_TYPES = ["full", "objective", "theory"] as const;
export type ExamCatalogueType = (typeof EXAM_CATALOGUE_TYPES)[number];

export type ExamCatalogueSession = (typeof EXAM_CATALOGUE_SESSIONS)[number];
export type ExamCatalogueSort = (typeof EXAM_CATALOGUE_SORTS)[number];
export type ExamCatalogueDirection = (typeof EXAM_CATALOGUE_DIRECTIONS)[number];

export type ExamCatalogueQuery = {
  subject: string;
  year: string;
  type: "" | ExamCatalogueType;
  session: "" | ExamCatalogueSession;
  q: string;
  sort: ExamCatalogueSort;
  direction: ExamCatalogueDirection;
  page: number;
};

export type ExamCataloguePage = {
  entries: CatalogueEntry[];
  total: number;
  page: number;
  totalPages: number;
  /** 1-based index of the first entry on this page; 0 when empty. */
  from: number;
  to: number;
  subjects: Array<{ value: string; label: string }>;
  years: number[];
  /** Group counts per session pill, with every other filter applied. */
  sessionCounts: Record<"" | ExamCatalogueSession, number>;
};

function first(value: string | string[] | undefined) {
  return (Array.isArray(value) ? value[0] : value) ?? "";
}

export function parseExamCatalogueQuery(raw: Record<string, string | string[] | undefined>): ExamCatalogueQuery {
  const rawType = first(raw.type);
  // Links saved before Full exam cards replaced the "Mixed" filter still work.
  const type = rawType === "mixed" ? "full" : rawType;
  const session = first(raw.session);
  const sort = first(raw.sort);
  const direction = first(raw.dir);
  const year = first(raw.year);
  const page = Number.parseInt(first(raw.page), 10);
  // Older links used newest/oldest, which sorted by examination year.
  const mappedSort = sort === "newest" || sort === "oldest" ? "year" : sort;
  const mappedDirection = sort === "oldest" ? "asc" : sort === "newest" ? "desc" : direction;
  return {
    subject: first(raw.subject).slice(0, 80),
    year: /^\d{4}$/.test(year) ? year : "",
    type: (EXAM_CATALOGUE_TYPES as readonly string[]).includes(type) ? (type as ExamCatalogueQuery["type"]) : "",
    session: (EXAM_CATALOGUE_SESSIONS as readonly string[]).includes(session) ? (session as ExamCatalogueSession) : "",
    q: first(raw.q).replace(/\s+/g, " ").trim().slice(0, 100),
    sort: (EXAM_CATALOGUE_SORTS as readonly string[]).includes(mappedSort) ? (mappedSort as ExamCatalogueSort) : "published",
    direction: mappedDirection === "asc" || mappedDirection === "desc"
      ? mappedDirection
      : mappedSort === "subject" ? "asc" : "desc",
    page: Number.isFinite(page) && page > 0 ? page : 1,
  };
}

/** Session of a catalogue card. Grouping never combines sessions, so one value describes the card. */
export function catalogueEntrySession(entry: CatalogueEntry): string | null {
  const paper = entry.kind === "full_exam" ? entry.objective : entry.kind === "component_exam" ? entry.components[0]?.paper : entry.paper;
  return paper?.session ?? null;
}

/** Session pill a card belongs to; every card belongs to exactly one, so the pills add up to All. */
export function catalogueSessionFilterValue(entry: CatalogueEntry): ExamCatalogueSession {
  const session = catalogueEntrySession(entry);
  return session === "may_june" || session === "nov_dec" || session === "custom" ? session : "unspecified";
}

export function catalogueEntryType(entry: CatalogueEntry): ExamCatalogueType {
  if (entry.kind === "full_exam" || entry.kind === "mixed" || (entry.kind === "component_exam" && entry.complete)) return "full";
  if (entry.kind === "component_exam") return entry.components[0]?.paper.paperType === "theory" ? "theory" : "objective";
  return entry.paper.paperType === "theory" ? "theory" : "objective";
}

export function catalogueEntryMatchesType(entry: CatalogueEntry, type: ExamCatalogueType): boolean {
  if (type === "full") return catalogueEntryType(entry) === "full";
  if (entry.kind === "component_exam") {
    return entry.components.some((component) => component.paper.paperType === type);
  }
  if (entry.kind === "full_exam") return type === "objective" || type === "theory";
  return catalogueEntryType(entry) === type;
}

function entryYear(entry: CatalogueEntry) {
  if (entry.kind === "full_exam" || entry.kind === "component_exam") return entry.year;
  return entry.paper.year ?? 0;
}

function entrySubject(entry: CatalogueEntry) {
  if (entry.kind === "full_exam" || entry.kind === "component_exam") return entry.subjectName;
  return entry.paper.subjectName;
}

/** Publication stamp for a card. Grouped sittings use the latest component publication so the sitting stays together. */
function entryPublishedAt(entry: CatalogueEntry) {
  const stamps = entry.kind === "full_exam"
    ? [entry.objective.publishedAt, entry.theory.publishedAt]
    : entry.kind === "component_exam"
      ? entry.components.map((component) => component.paper.publishedAt)
      : [entry.paper.publishedAt];
  return stamps.filter((value): value is string => Boolean(value)).sort().at(-1) ?? "";
}

/** Later sitting first within a year: Nov/Dec follows May/June. */
function sessionRank(session: string | null) {
  return session === "nov_dec" ? 2 : session === "may_june" ? 1 : 0;
}

export function sortCatalogueEntries(entries: CatalogueEntry[], sort: ExamCatalogueSort, direction: ExamCatalogueDirection = "desc") {
  const sign = direction === "asc" ? 1 : -1;
  return [...entries].sort((a, b) => {
    const subject = entrySubject(a).localeCompare(entrySubject(b));
    const year = entryYear(a) - entryYear(b);
    const session = sessionRank(catalogueEntrySession(a)) - sessionRank(catalogueEntrySession(b));
    const published = entryPublishedAt(a).localeCompare(entryPublishedAt(b));
    if (sort === "subject") return sign * subject || -year || -session;
    if (sort === "year") return sign * year || sign * session || subject;
    return sign * published || -year || subject;
  });
}

export function buildExamCataloguePage(
  papers: StudentExamPaperWithMatch[],
  staffPairs: StaffFullExamPair[],
  query: ExamCatalogueQuery,
  pageSize = EXAM_CATALOGUE_PAGE_SIZE,
  examGroups: ConfirmedExamGroup[] = [],
): ExamCataloguePage {
  const subjects = [...new Map(papers.map((p) => [p.subjectSlug, { value: p.subjectSlug, label: p.subjectName }])).values()].sort(
    (a, b) => a.label.localeCompare(b.label),
  );
  const years = [...new Set(papers.map((p) => p.year).filter((x): x is number => x !== null))].sort((a, b) => b - a);

  const structural = papers.filter(
    (p) =>
      (!query.subject || p.subjectSlug === query.subject) &&
      (!query.year || String(p.year) === query.year),
  );
  const searched = filterExamPapersBySearch(structural, query.q);
  const grouped = buildExamCatalogueEntries(searched, staffPairs, examGroups).filter(
    (entry) => !query.type || catalogueEntryMatchesType(entry, query.type),
  );

  const sessionCounts: ExamCataloguePage["sessionCounts"] = { "": grouped.length, may_june: 0, nov_dec: 0, custom: 0, unspecified: 0 };
  for (const entry of grouped) sessionCounts[catalogueSessionFilterValue(entry)] += 1;

  const filtered = query.session ? grouped.filter((entry) => catalogueSessionFilterValue(entry) === query.session) : grouped;
  const sorted = sortCatalogueEntries(filtered, query.sort, query.direction);
  const total = sorted.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(Math.max(1, query.page), totalPages);
  const start = (page - 1) * pageSize;
  const entries = sorted.slice(start, start + pageSize);
  return {
    entries,
    total,
    page,
    totalPages,
    from: total ? start + 1 : 0,
    to: start + entries.length,
    subjects,
    years,
    sessionCounts,
  };
}

/** Compact page list: first, last, current ±1, with null for gaps. */
export function paginationItems(page: number, totalPages: number): Array<number | null> {
  const wanted = new Set([1, totalPages, page - 1, page, page + 1].filter((n) => n >= 1 && n <= totalPages));
  const sorted = [...wanted].sort((a, b) => a - b);
  const items: Array<number | null> = [];
  for (const n of sorted) {
    const previous = items[items.length - 1];
    if (typeof previous === "number" && n - previous > 1) items.push(null);
    items.push(n);
  }
  return items;
}
