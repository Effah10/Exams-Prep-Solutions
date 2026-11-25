"use client";

import { ChevronDown, Search } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useMemo, useState, useTransition } from "react";

import { AdminSelect, type AdminSelectOption } from "@/components/admin/content/admin-select";
import {
  NO_TOPIC_FILTER,
  questionFilterQuery,
  type QuestionFilters,
  type QuestionKind,
  type QuestionState,
  type QuestionSubjectOption,
  type QuestionTopicOption,
} from "@/lib/content/question-rules";
import { cn } from "@/utils/cn";
import c from "@/components/admin/content/admin-content.module.css";
import dash from "@/components/admin/admin-dashboard.module.css";
import styles from "@/components/admin/content/question-bank.module.css";

export type QuestionBankFilterPaper = { id: string; title: string };

function bankListHref(base: string, persist: Record<string, string>, next: QuestionFilters, page = 1) {
  const search = new URLSearchParams(questionFilterQuery(next, page));
  for (const [key, value] of Object.entries(persist)) search.set(key, value);
  const query = search.toString();
  return query ? `${base}?${query}` : base;
}

/** Filters live in the URL; dropdowns navigate immediately and search is debounced. */
export function QuestionBankFilters({
  filters,
  subjects,
  topics,
  yearOptions,
  papers,
  bankBase,
  persist,
  clearHref,
}: {
  filters: QuestionFilters;
  subjects: QuestionSubjectOption[];
  topics: QuestionTopicOption[];
  yearOptions: number[];
  papers: QuestionBankFilterPaper[] | null;
  bankBase: string;
  persist: Record<string, string>;
  clearHref: string | null;
}) {
  const t = useTranslations("admin.questionBank.filters");
  const router = useRouter();
  const [, startTransition] = useTransition();
  const [query, setQuery] = useState(filters.q);
  const [querySource, setQuerySource] = useState(filters.q);
  const [moreOpen, setMoreOpen] = useState(Boolean(filters.topicId));
  const inactiveTag = t("inactiveTag");

  if (filters.q !== querySource) {
    setQuerySource(filters.q);
    setQuery(filters.q);
  }

  function push(next: QuestionFilters) {
    startTransition(() => {
      router.push(bankListHref(bankBase, persist, { ...next, page: 1 }));
    });
  }

  useEffect(() => {
    if (query === filters.q) return;
    const timer = window.setTimeout(() => {
      startTransition(() => {
        router.push(bankListHref(bankBase, persist, { ...filters, q: query, page: 1 }));
      });
    }, 300);
    return () => window.clearTimeout(timer);
  }, [query, filters, router, bankBase, persist, startTransition]);

  const subjectOptions: AdminSelectOption[] = useMemo(
    () => [
      { value: "", label: t("allSubjects") },
      ...subjects.map((subject) => ({
        value: subject.id,
        label: subject.name,
        tag: subject.isActive ? undefined : inactiveTag,
      })),
    ],
    [subjects, t, inactiveTag],
  );
  const topicOptions: AdminSelectOption[] = useMemo(
    () => [
      { value: "", label: t("allTopics") },
      { value: NO_TOPIC_FILTER, label: t("unassigned") },
      ...topics
        .filter((topic) => topic.subjectId === filters.subjectId)
        .map((topic) => ({ value: topic.id, label: topic.name, tag: topic.isActive ? undefined : inactiveTag })),
    ],
    [topics, filters.subjectId, t, inactiveTag],
  );
  const yearSelectOptions: AdminSelectOption[] = useMemo(
    () => [
      { value: "", label: t("allYears") },
      ...yearOptions.map((value) => ({ value: String(value), label: String(value) })),
    ],
    [yearOptions, t],
  );
  const paperSelectOptions: AdminSelectOption[] = useMemo(
    () => [
      { value: "", label: t("allPapers") },
      ...(papers ?? []).map((paper) => ({ value: paper.id, label: paper.title })),
    ],
    [papers, t],
  );
  const typeOptions: AdminSelectOption[] = [
    { value: "", label: t("allTypes") },
    { value: "objective", label: t("objective") },
    { value: "theory", label: t("theory") },
  ];
  const statusOptions: AdminSelectOption[] = [
    { value: "", label: t("allStatuses") },
    { value: "draft", label: t("draft"), tone: "amber" },
    { value: "published", label: t("published"), tone: "green" },
    { value: "archived", label: t("archived"), tone: "muted" },
  ];

  return (
    <form
      onSubmit={(event) => event.preventDefault()}
      className={cn(dash.card, styles.bankFilters)}
      role="search"
      aria-label={t("label")}
    >
      <div className={styles.bankSearch}>
        <label htmlFor="bank-q" className={c.label}>
          {t("search")}
        </label>
        <div className={c.searchWrap}>
          <Search aria-hidden="true" size={16} className={c.searchIcon} />
          <input
            id="bank-q"
            type="search"
            className={c.input}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t("searchPlaceholder")}
            maxLength={100}
          />
        </div>
      </div>
      <div>
        <label id="bank-subject-label" htmlFor="bank-subject" className={c.label}>
          {t("subject")}
        </label>
        <AdminSelect
          id="bank-subject"
          labelId="bank-subject-label"
          value={filters.subjectId}
          options={subjectOptions}
          search={{ label: t("searchSubjects"), noMatches: t("noSubjectMatches"), searchFrom: 6 }}
          onChange={(value) => {
            push({
              ...filters,
              subjectId: value,
              topicId:
                value === filters.subjectId ? filters.topicId : filters.topicId === NO_TOPIC_FILTER ? NO_TOPIC_FILTER : "",
              examPaperId: value === filters.subjectId ? filters.examPaperId : "",
            });
          }}
        />
      </div>
      {papers && papers.length ? (
        <div>
          <label id="bank-paper-label" htmlFor="bank-paper" className={c.label}>
            {t("paper")}
          </label>
          <AdminSelect
            id="bank-paper"
            labelId="bank-paper-label"
            value={filters.examPaperId}
            options={paperSelectOptions}
            search={{ label: t("searchPapers"), noMatches: t("noPaperMatches"), searchFrom: 6 }}
            onChange={(examPaperId) => push({ ...filters, examPaperId })}
          />
        </div>
      ) : null}
      <div>
        <label id="bank-year-label" htmlFor="bank-year" className={c.label}>
          {t("year")}
        </label>
        <AdminSelect
          id="bank-year"
          labelId="bank-year-label"
          value={filters.year}
          options={yearSelectOptions}
          search={{ label: t("searchYears"), noMatches: t("noYearMatches"), searchFrom: 8 }}
          onChange={(year) => push({ ...filters, year })}
        />
      </div>
      <div>
        <label id="bank-type-label" htmlFor="bank-type" className={c.label}>
          {t("type")}
        </label>
        <AdminSelect
          id="bank-type"
          labelId="bank-type-label"
          value={filters.type}
          options={typeOptions}
          onChange={(type) => push({ ...filters, type: type as QuestionKind | "" })}
        />
      </div>
      <div>
        <label id="bank-status-label" htmlFor="bank-status" className={c.label}>
          {t("status")}
        </label>
        <AdminSelect
          id="bank-status"
          labelId="bank-status-label"
          value={filters.status}
          options={statusOptions}
          onChange={(status) => push({ ...filters, status: status as QuestionState | "" })}
        />
      </div>
      <div className={styles.bankMoreFilters}>
        <button
          type="button"
          className={styles.moreFiltersToggle}
          aria-expanded={moreOpen}
          onClick={() => setMoreOpen((open) => !open)}
        >
          {t("moreFilters")}
          <ChevronDown aria-hidden="true" size={16} data-open={moreOpen || undefined} />
        </button>
        {moreOpen ? (
          <div className={styles.moreFiltersPanel}>
            <div>
              <label id="bank-topic-label" htmlFor="bank-topic" className={c.label}>
                {t("topic")}
              </label>
              <AdminSelect
                id="bank-topic"
                labelId="bank-topic-label"
                value={filters.topicId}
                options={topicOptions}
                search={{ label: t("searchTopics"), noMatches: t("noTopicMatches"), searchFrom: 6 }}
                onChange={(topicId) => push({ ...filters, topicId })}
              />
            </div>
          </div>
        ) : null}
      </div>
      {clearHref ? (
        <div className={styles.bankFilterButtons}>
          <Link href={clearHref} className={c.buttonQuiet}>
            {t("clear")}
          </Link>
        </div>
      ) : null}
    </form>
  );
}