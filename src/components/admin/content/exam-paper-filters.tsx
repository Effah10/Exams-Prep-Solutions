"use client";

import { Search, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState, useTransition } from "react";

import { AdminSelect } from "@/components/admin/content/admin-select";
import common from "@/components/admin/content/admin-content.module.css";
import styles from "@/components/admin/content/exam-paper.module.css";
import {
  examPaperFilterQuery,
  type ExamPaperFilters,
  type ExamPaperType,
} from "@/lib/content/exam-paper-rules";
import type { AdminSubjectRow } from "@/lib/content/manage-rules";
import { adminRoutes } from "@/lib/constants/routes";
import { cn } from "@/utils/cn";

const FORMAT_OPTIONS: Array<ExamPaperType | ""> = ["", "objective", "theory", "mixed"];

function listHref(filters: ExamPaperFilters) {
  const query = examPaperFilterQuery({ ...filters, page: 1 }, { includePage: false });
  return query ? `${adminRoutes.examPapers}?${query}` : adminRoutes.examPapers;
}

/** Live catalogue filters: URL is the source of truth; search is debounced. */
export function ExamPaperFiltersBar({
  filters,
  subjects,
  yearOptions,
  resultCount,
  canSelect = false,
  selecting = false,
  onSelectingChange,
}: {
  filters: ExamPaperFilters;
  subjects: AdminSubjectRow[];
  yearOptions: number[];
  resultCount?: number;
  canSelect?: boolean;
  selecting?: boolean;
  onSelectingChange?: (next: boolean) => void;
}) {
  const t = useTranslations("admin.examPapers");
  const router = useRouter();
  const [, startTransition] = useTransition();
  const inputRef = useRef<HTMLInputElement | null>(null);
  const requestId = useRef(0);
  const [query, setQuery] = useState(filters.q);
  const [querySource, setQuerySource] = useState(filters.q);
  const archivedView = filters.view === "archived";

  if (filters.q !== querySource) {
    setQuerySource(filters.q);
    setQuery(filters.q);
  }

  function push(next: ExamPaperFilters) {
    const id = ++requestId.current;
    startTransition(() => {
      if (id !== requestId.current) return;
      router.push(listHref(next));
    });
  }

  useEffect(() => {
    if (query === filters.q) return;
    const timer = window.setTimeout(() => {
      const id = ++requestId.current;
      startTransition(() => {
        if (id !== requestId.current) return;
        router.push(listHref({ ...filters, q: query.replace(/\s+/g, " ").trim().slice(0, 100), page: 1 }));
        // Preserve caret after navigation when the input is still mounted.
        queueMicrotask(() => inputRef.current?.focus());
      });
    }, 300);
    return () => window.clearTimeout(timer);
  }, [query, filters, router, startTransition]);

  const hasFilters = Boolean(
    filters.q || filters.subjectId || filters.year || filters.type || (filters.status && filters.status !== "archived"),
  );
  const clearHref = listHref({
    q: "",
    subjectId: "",
    year: "",
    status: archivedView ? "archived" : "",
    type: "",
    view: archivedView ? "archived" : "active",
    page: 1,
  });

  return (
    <form
      className={styles.filters}
      role="search"
      aria-label={t("search")}
      onSubmit={(event) => event.preventDefault()}
    >
      <div className={styles.filterPrimary}>
        <label className={styles.filterSearch}>
          <span className={common.label}>{t("search")}</span>
          <div className={common.searchWrap}>
            <Search aria-hidden="true" size={16} className={common.searchIcon} />
            <input
              ref={inputRef}
              id="exam-paper-q"
              type="search"
              className={common.input}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t("searchPlaceholder")}
              maxLength={100}
              autoComplete="off"
            />
            {query ? (
              <button
                type="button"
                className={styles.searchClear}
                aria-label={t("clearSearch")}
                onClick={() => {
                  setQuery("");
                  push({ ...filters, q: "", page: 1 });
                  inputRef.current?.focus();
                }}
              >
                <X aria-hidden="true" size={14} />
              </button>
            ) : null}
          </div>
        </label>
        <div>
          <label id="paper-subject-label" htmlFor="paper-subject" className={common.label}>
            {t("fields.subject")}
          </label>
          <AdminSelect
            id="paper-subject"
            labelId="paper-subject-label"
            value={filters.subjectId}
            options={[
              { value: "", label: t("allSubjects") },
              ...subjects.map((subject) => ({ value: subject.id, label: subject.name })),
            ]}
            search={{ label: t("searchSubjects"), noMatches: t("noSubjects"), searchFrom: 6 }}
            onChange={(subjectId) => push({ ...filters, subjectId, page: 1 })}
          />
        </div>
        <div>
          <label id="paper-year-label" htmlFor="paper-year" className={common.label}>
            {t("fields.year")}
          </label>
          <AdminSelect
            id="paper-year"
            labelId="paper-year-label"
            value={filters.year ? String(filters.year) : ""}
            options={[
              { value: "", label: t("allYears") },
              ...yearOptions.map((year) => ({ value: String(year), label: String(year) })),
            ]}
            onChange={(year) =>
              push({
                ...filters,
                year: year ? Number(year) : "",
                page: 1,
              })
            }
          />
        </div>
        {!archivedView ? (
          <div>
            <label id="paper-status-label" htmlFor="paper-status" className={common.label}>
              {t("status")}
            </label>
            <AdminSelect
              id="paper-status"
              labelId="paper-status-label"
              value={filters.status === "archived" ? "" : filters.status}
              options={[
                { value: "", label: t("allStatuses") },
                ...(["draft", "published"] as const).map((value) => ({ value, label: t(`statuses.${value}`) })),
              ]}
              onChange={(status) =>
                push({
                  ...filters,
                  status: status === "draft" || status === "published" ? status : "",
                  page: 1,
                })
              }
            />
          </div>
        ) : null}
        {hasFilters ? (
          <div className={styles.filterClearWrap}>
            <Link href={clearHref} className={styles.clearFilters}>
              {t("clearFilters")}
            </Link>
          </div>
        ) : null}
      </div>
      <div className={styles.filterFooter}>
        <div className={styles.formatSwitch} role="group" aria-label={t("formatFilter")}>
          {FORMAT_OPTIONS.map((value) => {
            const active = filters.type === value;
            const label =
              value === ""
                ? t("formats.all")
                : value === "objective"
                  ? t("types.objective")
                  : value === "theory"
                    ? t("types.theory")
                    : t("types.mixed");
            return (
              <button
                key={value || "all"}
                type="button"
                className={cn(styles.formatSwitchBtn, active && styles.formatSwitchBtnActive)}
                aria-pressed={active}
                data-active={active || undefined}
                onClick={() => {
                  if (filters.type === value) return;
                  push({ ...filters, type: value, page: 1 });
                }}
              >
                {label}
              </button>
            );
          })}
        </div>
        <div className={styles.filterFooterMeta}>
          {typeof resultCount === "number" ? (
            <p className={styles.resultCount} aria-live="polite">
              {t("resultCount", { count: resultCount })}
            </p>
          ) : null}
          {canSelect && onSelectingChange ? (
            <label className={styles.bulkCheck}>
              <input
                type="checkbox"
                checked={selecting}
                onChange={(event) => onSelectingChange(event.target.checked)}
                data-testid="exam-paper-select-toggle"
              />{" "}
              {t("selectPapers")}
            </label>
          ) : null}
        </div>
      </div>
    </form>
  );
}
