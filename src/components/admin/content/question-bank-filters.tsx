"use client";

import { ChevronDown, Search } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";

import { AdminSelect, type AdminSelectOption } from "@/components/admin/content/admin-select";
import { NO_TOPIC_FILTER, type QuestionFilters, type QuestionSubjectOption, type QuestionTopicOption } from "@/lib/content/question-rules";
import { cn } from "@/utils/cn";
import c from "@/components/admin/content/admin-content.module.css";
import dash from "@/components/admin/admin-dashboard.module.css";
import styles from "@/components/admin/content/question-bank.module.css";

/** GET form: filters live in the URL so they survive paging and the round trip through the editor. */
export function QuestionBankFilters({
  filters,
  subjects,
  topics,
  yearOptions,
  action,
  persist,
  clearHref,
}: {
  filters: QuestionFilters;
  subjects: QuestionSubjectOption[];
  topics: QuestionTopicOption[];
  yearOptions: number[];
  action: string;
  persist: Record<string, string>;
  clearHref: string | null;
}) {
  const t = useTranslations("admin.questionBank.filters");
  const [subjectId, setSubjectId] = useState(filters.subjectId);
  const [topicId, setTopicId] = useState(filters.topicId);
  const [year, setYear] = useState(filters.year);
  const [type, setType] = useState<string>(filters.type);
  const [status, setStatus] = useState<string>(filters.status);
  const [moreOpen, setMoreOpen] = useState(Boolean(filters.topicId || filters.examPaperId));
  const inactiveTag = t("inactiveTag");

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
        .filter((topic) => topic.subjectId === subjectId)
        .map((topic) => ({ value: topic.id, label: topic.name, tag: topic.isActive ? undefined : inactiveTag })),
    ],
    [topics, subjectId, t, inactiveTag],
  );
  const yearSelectOptions: AdminSelectOption[] = useMemo(
    () => [
      { value: "", label: t("allYears") },
      ...yearOptions.map((value) => ({ value: String(value), label: String(value) })),
    ],
    [yearOptions, t],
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
    <form method="get" action={action} className={cn(dash.card, styles.bankFilters)} role="search" aria-label={t("label")}>
      {Object.entries(persist).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      {filters.examPaperId ? <input type="hidden" name="paper" value={filters.examPaperId} /> : null}
      <div className={styles.bankSearch}>
        <label htmlFor="bank-q" className={c.label}>
          {t("search")}
        </label>
        <div className={c.searchWrap}>
          <Search aria-hidden="true" size={16} className={c.searchIcon} />
          <input
            id="bank-q"
            name="q"
            type="search"
            className={c.input}
            defaultValue={filters.q}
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
          name="subject"
          value={subjectId}
          options={subjectOptions}
          search={{ label: t("searchSubjects"), noMatches: t("noSubjectMatches"), searchFrom: 6 }}
          onChange={(value) => {
            setSubjectId(value);
            setTopicId((current) => (current === NO_TOPIC_FILTER ? current : ""));
          }}
        />
      </div>
      <div>
        <label id="bank-year-label" htmlFor="bank-year" className={c.label}>
          {t("year")}
        </label>
        <AdminSelect
          id="bank-year"
          labelId="bank-year-label"
          name="year"
          value={year}
          options={yearSelectOptions}
          search={{ label: t("searchYears"), noMatches: t("noYearMatches"), searchFrom: 8 }}
          onChange={setYear}
        />
      </div>
      <div>
        <label id="bank-type-label" htmlFor="bank-type" className={c.label}>
          {t("type")}
        </label>
        <AdminSelect id="bank-type" labelId="bank-type-label" name="type" value={type} options={typeOptions} onChange={setType} />
      </div>
      <div>
        <label id="bank-status-label" htmlFor="bank-status" className={c.label}>
          {t("status")}
        </label>
        <AdminSelect
          id="bank-status"
          labelId="bank-status-label"
          name="status"
          value={status}
          options={statusOptions}
          onChange={setStatus}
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
                name="topic"
                value={topicId}
                options={topicOptions}
                search={{ label: t("searchTopics"), noMatches: t("noTopicMatches"), searchFrom: 6 }}
                onChange={setTopicId}
              />
            </div>
          </div>
        ) : topicId ? (
          <input type="hidden" name="topic" value={topicId} />
        ) : null}
      </div>
      <div className={styles.bankFilterButtons}>
        <button type="submit" className={c.buttonSecondary}>
          {t("apply")}
        </button>
        {clearHref ? (
          <Link href={clearHref} className={c.buttonQuiet}>
            {t("clear")}
          </Link>
        ) : null}
      </div>
    </form>
  );
}
