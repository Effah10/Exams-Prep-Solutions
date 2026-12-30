"use client";

import { Search, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState, useTransition } from "react";

import { AdminSelect } from "@/components/admin/content/admin-select";
import common from "@/components/admin/content/admin-content.module.css";
import styles from "@/components/admin/content/exam-paper.module.css";
import { createFilterNavigationProgress } from "@/components/feedback/filter-navigation-progress";
import {
  examPaperFilterQuery,
  type ExamPaperFilters,
  type ExamPaperSessionFilter,
  type ExamPaperType,
} from "@/lib/content/exam-paper-rules";
import type { AdminSubjectRow } from "@/lib/content/manage-rules";
import { adminRoutes } from "@/lib/constants/routes";
import { cn } from "@/utils/cn";

const FORMAT_OPTIONS: Array<ExamPaperType | ""> = ["", "objective", "theory", "mixed"];
const SESSION_OPTIONS: Array<ExamPaperSessionFilter | ""> = ["", "may_june", "nov_dec", "custom", "missing"];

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
  const progressRef = useRef<ReturnType<typeof createFilterNavigationProgress> | null>(null);
  if (progressRef.current == null) progressRef.current = createFilterNavigationProgress("admin-exam-filters");
  const [query, setQuery] = useState(filters.q);
  const [querySource, setQuerySource] = useState(filters.q);
  const archivedView = filters.view === "archived";
  const currentHref = listHref(filters);

  if (filters.q !== querySource) {
    setQuerySource(filters.q);
    setQuery(filters.q);
  }

  function push(next: ExamPaperFilters) {
    const href = listHref(next);
    if (href === currentHref) return;
    const progress = progressRef.current!;
    const { accepted, requestId } = progress.begin(href);
    if (!accepted) return;
    startTransition(() => {
      if (!progress.isCurrent(requestId)) return;
      router.push(href);
    });
  }

  useEffect(() => {
    progressRef.current?.completeIfMatched(currentHref);
  }, [currentHref]);

  useEffect(() => () => progressRef.current?.dispose(), []);

  useEffect(() => {
    if (query === filters.q) return;
    const timer = window.setTimeout(() => {
      push({ ...filters, q: query.replace(/\s+/g, " ").trim().slice(0, 100), page: 1 });
      queueMicrotask(() => inputRef.current?.focus());
    }, 300);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- debounce search into URL only
  }, [query, filters.q]);

  const hasFilters = Boolean(
    filters.q ||
      filters.subjectId ||
      filters.year ||
      filters.type ||
      filters.session ||
      archivedView ||
      (filters.status && filters.status !== "archived"),
  );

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
        <div>
          <label id="paper-status-label" htmlFor="paper-status" className={common.label}>
            {t("status")}
          </label>
          <AdminSelect
            id="paper-status"
            labelId="paper-status-label"
            value={archivedView ? "archived" : filters.status === "draft" || filters.status === "published" ? filters.status : ""}
            options={[
              { value: "", label: t("allStatuses") },
              { value: "draft", label: t("statuses.draft") },
              { value: "published", label: t("statuses.published") },
              { value: "archived", label: t("statuses.archived") },
            ]}
            onChange={(status) => {
              if (status === "archived") {
                push({
                  ...filters,
                  status: "",
                  view: "archived",
                  page: 1,
                });
                return;
              }
              push({
                ...filters,
                status: status === "draft" || status === "published" ? status : "",
                view: "active",
                page: 1,
              });
            }}
          />
        </div>
        {hasFilters ? (
          <div className={styles.filterClearWrap}>
            <button
              type="button"
              className={styles.clearFilters}
              onClick={() =>
                push({
                  q: "",
                  subjectId: "",
                  year: "",
                  status: archivedView ? "archived" : "",
                  type: "",
                  session: "",
                  view: archivedView ? "archived" : "active",
                  page: 1,
                  pageSize: filters.pageSize,
                })
              }
            >
              {t("clearFilters")}
            </button>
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
        <div className={styles.formatSwitch} role="group" aria-label={t("sessionFilter")} data-testid="exam-paper-session-filter">
          {SESSION_OPTIONS.map((value) => {
            const active = filters.session === value;
            return (
              <button
                key={value || "all"}
                type="button"
                className={cn(styles.formatSwitchBtn, active && styles.formatSwitchBtnActive)}
                aria-pressed={active}
                data-active={active || undefined}
                data-session={value || "all"}
                onClick={() => {
                  if (filters.session === value) return;
                  push({ ...filters, session: value, page: 1 });
                }}
              >
                {value === "" ? t("sessionFilters.all") : t(`sessionFilters.${value}`)}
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
