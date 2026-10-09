/** Admin student directory filters and paging. Pure — safe for client and server. */

export const STUDENT_ACCESS_FILTERS = ["all", "active", "none"] as const;
export const STUDENT_STATUS_FILTERS = ["all", "active", "inactive"] as const;
export const STUDENT_PAGE_SIZE = 50;
const MAX_STUDENT_PAGE = 20000;

export type AdminStudentFilters = {
  q: string;
  access: (typeof STUDENT_ACCESS_FILTERS)[number];
  candidate: string;
  country: string;
  status: (typeof STUDENT_STATUS_FILTERS)[number];
  page: number;
};

function pick<T extends string>(value: unknown, allowed: readonly T[]): T {
  return typeof value === "string" && (allowed as readonly string[]).includes(value) ? (value as T) : allowed[0];
}

export function parseStudentFilters(params: Record<string, string | string[] | undefined>): AdminStudentFilters {
  const one = (key: string) => {
    const value = params[key];
    return (Array.isArray(value) ? value[0] : value)?.trim() ?? "";
  };
  const candidate = one("candidate");
  const country = one("country").toUpperCase();
  const page = /^\d{1,6}$/.test(one("page")) ? Number(one("page")) : 1;
  return {
    q: one("q").slice(0, 120),
    access: pick(one("access"), STUDENT_ACCESS_FILTERS),
    candidate: candidate === "school" || candidate === "private" ? candidate : "",
    country: /^[A-Z]{2}$/.test(country) ? country : "",
    status: pick(one("status"), STUDENT_STATUS_FILTERS),
    page: Math.min(Math.max(page, 1), MAX_STUDENT_PAGE),
  };
}

/** Query string for a directory page. Page 1 is omitted so filter links stay canonical. */
export function studentDirectoryQuery(filters: AdminStudentFilters, page = filters.page) {
  const params = new URLSearchParams();
  if (filters.q) params.set("q", filters.q);
  if (filters.access !== "all") params.set("access", filters.access);
  if (filters.candidate) params.set("candidate", filters.candidate);
  if (filters.country) params.set("country", filters.country);
  if (filters.status !== "all") params.set("status", filters.status);
  if (page > 1) params.set("page", String(page));
  const query = params.toString();
  return query ? `?${query}` : "";
}

/** Page numbers to show around the current page; null marks a gap. */
export function studentPageWindow(page: number, pageCount: number): (number | null)[] {
  if (pageCount <= 7) return Array.from({ length: pageCount }, (_, i) => i + 1);
  const pages = new Set([1, pageCount, page - 1, page, page + 1].filter((n) => n >= 1 && n <= pageCount));
  const sorted = [...pages].sort((a, b) => a - b);
  const out: (number | null)[] = [];
  sorted.forEach((n, i) => {
    if (i > 0 && n - sorted[i - 1] > 1) out.push(null);
    out.push(n);
  });
  return out;
}
