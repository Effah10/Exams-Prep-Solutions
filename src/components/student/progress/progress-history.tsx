"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { formatDate, formatNumber } from "@/i18n/display";
import { fetchProgressHistoryAction } from "@/lib/student/progress/history-action";
import {
  PROGRESS_PAGE_SIZE,
  parseProgressMode,
  parseProgressPage,
  progressModeLabelKey,
  progressQueryAfter,
  progressSearch,
  type ProgressMode,
  type ProgressQuery,
} from "@/lib/student/progress/links";
import type { ProgressHistory, ProgressHistoryItem } from "@/lib/student/progress/parse";
import styles from "./student-progress.module.css";

const MODES: ProgressMode[] = ["all", "learn", "past_paper", "mock_instant", "mock_end"];
const UNKNOWN_SUBJECT = "00000000-0000-0000-0000-000000000000";

type SubjectOption = { id: string; name: string; slug: string };

export function ProgressHistory({
  history,
  mode,
  subject,
  page,
  subjects,
  fixture = false,
}: {
  history: ProgressHistory;
  mode: ProgressMode;
  subject: string;
  page: number;
  subjects: SubjectOption[];
  /** Sample rows only. The signed-in page always asks the server for one page. */
  fixture?: boolean;
}) {
  const t = useTranslations("student.progress");
  const locale = useLocale();
  const initial = { mode, subject, page };
  const sample = useRef(history.items);
  const [query, setQuery] = useState<ProgressQuery>(initial);
  const [rows, setRows] = useState<ProgressHistory>(() => (fixture ? filterFixture(history.items, initial) : history));
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState("");
  const request = useRef(0);
  const shown = useRef<ProgressQuery>(initial);

  const apply = useCallback(async (next: ProgressQuery, historyMode: "push" | "replace" | "none") => {
    const id = ++request.current;
    setQuery(next);
    setPending(true);
    const href = locationHref(next);
    if (historyMode === "push") window.history.pushState(null, "", href);
    if (historyMode === "replace") window.history.replaceState(null, "", href);
    if (fixture) {
      if (id !== request.current) return;
      const filtered = filterFixture(sample.current, next);
      setRows(filtered);
      shown.current = next;
      setPending(false);
      setNotice(filtered.items.length === 0 ? t("historyEmpty") : t("historyUpdated", { count: filtered.total }));
      return;
    }
    const match = subjects.find((item) => item.slug === next.subject);
    const result = await fetchProgressHistoryAction({
      mode: next.mode,
      subjectId: next.subject ? match?.id ?? UNKNOWN_SUBJECT : null,
      page: next.page,
    });
    if (id !== request.current) return;
    setPending(false);
    if (result.status === "ok") {
      setRows(result.data);
      shown.current = next;
      setNotice(result.data.items.length === 0 ? t("historyEmpty") : t("historyUpdated", { count: result.data.total }));
      return;
    }
    setQuery(shown.current);
    window.history.replaceState(null, "", locationHref(shown.current));
    setNotice(t("historyError"));
  }, [fixture, subjects, t]);

  useEffect(() => {
    const onPop = () => {
      const params = new URLSearchParams(window.location.search);
      void apply({
        mode: parseProgressMode(params.get("mode") ?? undefined),
        subject: params.get("subject") ?? "",
        page: parseProgressPage(params.get("page") ?? undefined),
      }, "none");
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [apply]);

  const pages = Math.max(1, Math.ceil(rows.total / (rows.limit || PROGRESS_PAGE_SIZE)));
  const filtered = query.mode !== "all" || query.subject !== "";

  return (
    <section className={styles.history} aria-busy={pending}>
      <h2>{t("historyTitle")}</h2>
      <div className={styles.toolbar}>
        <div className={styles.chips} role="group" aria-label={t("modesLabel")}>
          {MODES.map((item) => (
            <button
              key={item}
              type="button"
              className={styles.chip}
              aria-pressed={item === query.mode}
              onClick={() => {
                if (item !== query.mode) void apply(progressQueryAfter(query, { mode: item }, "filter"), "push");
              }}
            >
              {t(`filter_${item}`)}
            </button>
          ))}
        </div>
        <label className={styles.subjectField}>
          <span>{t("subject")}</span>
          <Select
            id="progress-subject"
            className={styles.subjectSelect}
            value={query.subject}
            onChange={(event) => {
              const value = event.target.value;
              if (value !== query.subject) void apply(progressQueryAfter(query, { subject: value }, "filter"), "push");
            }}
          >
            <option value="">{t("allSubjects")}</option>
            {subjects.map((item) => <option key={item.id} value={item.slug}>{item.name}</option>)}
          </Select>
        </label>
        {filtered ? (
          <Button variant="ghost" onClick={() => void apply({ mode: "all", subject: "", page: 1 }, "push")}>
            {t("clear")}
          </Button>
        ) : null}
      </div>
      <p className={pending ? styles.status : styles.live} role="status">{pending ? t("updating") : notice}</p>
      {rows.items.length === 0 ? <p className={styles.note}>{t("historyEmpty")}</p> : (
        <ul className={pending ? styles.listPending : styles.list}>
          {rows.items.map((item) => (
            <li key={item.id} className={styles.attempt}>
              <h3>{item.subjectName}</h3>
              <p className={styles.meta}>{item.theory ? t("historyTheory") : t(progressModeLabelKey(item.learningMode, item.feedbackMode))}</p>
              <p className={styles.meta}>{item.submittedAt ? formatDate(item.submittedAt, locale) : t("none")}</p>
              <p className={styles.score}>
                {item.awaitingAssessment
                  ? t("awaitingAssessment")
                  : item.percentage === null ? t("none") : t("percent", { value: formatNumber(item.percentage, locale) })}
              </p>
              <Button href={item.href} variant="secondary" className={styles.results}>{t("results")}</Button>
            </li>
          ))}
        </ul>
      )}
      <div className={styles.pager}>
        {query.page > 1 ? (
          <button type="button" className={styles.pageLink} onClick={() => void apply(progressQueryAfter(query, { page: query.page - 1 }, "page"), "push")}>{t("previous")}</button>
        ) : <span />}
        <span>{t("page", { page: query.page, pages })}</span>
        {query.page < pages ? (
          <button type="button" className={styles.pageLink} onClick={() => void apply(progressQueryAfter(query, { page: query.page + 1 }, "page"), "push")}>{t("next")}</button>
        ) : <span />}
      </div>
    </section>
  );
}

function locationHref(query: ProgressQuery) {
  const params = new URLSearchParams(window.location.search);
  params.delete("mode");
  params.delete("subject");
  params.delete("page");
  const next = new URLSearchParams(progressSearch(query));
  next.forEach((value, key) => params.set(key, value));
  const text = params.toString();
  return text ? `${window.location.pathname}?${text}` : window.location.pathname;
}

function filterFixture(items: ProgressHistoryItem[], query: ProgressQuery): ProgressHistory {
  const matched = items.filter((item) => {
    if (query.subject && item.subjectSlug !== query.subject) return false;
    if (query.mode === "learn") return item.learningMode !== "mock" && item.learningMode !== "past_paper";
    if (query.mode === "past_paper") return item.learningMode === "past_paper";
    if (query.mode === "mock_instant") return item.learningMode === "mock" && item.feedbackMode === "instant";
    if (query.mode === "mock_end") return item.learningMode === "mock" && item.feedbackMode !== "instant";
    return true;
  });
  const start = (query.page - 1) * PROGRESS_PAGE_SIZE;
  return { total: matched.length, limit: PROGRESS_PAGE_SIZE, offset: start, items: matched.slice(start, start + PROGRESS_PAGE_SIZE) };
}
