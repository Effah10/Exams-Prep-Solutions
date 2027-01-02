"use client";

import { ChevronLeft, ChevronRight, CheckCheck, EyeOff, History, MoreHorizontal } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";

import { useStudentResultsUnread } from "@/components/student/results/results-unread-provider";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { formatDate, formatNumber } from "@/i18n/display";
import { fetchProgressHistoryAction, setProgressHistoryHiddenAction } from "@/lib/student/progress/history-action";
import {
  PROGRESS_PAGE_SIZE,
  parseProgressMode,
  parseProgressPage,
  parseProgressView,
  progressModeLabelKey,
  progressQueryAfter,
  progressSearch,
  type ProgressHistoryView,
  type ProgressMode,
  type ProgressQuery,
} from "@/lib/student/progress/links";
import type { ProgressHistory, ProgressHistoryItem } from "@/lib/student/progress/parse";
import { markAllResultsViewedAction } from "@/lib/student/results/viewed-actions";
import styles from "./student-progress.module.css";

const MODES: ProgressMode[] = ["all", "learn", "past_paper", "mock_instant", "mock_end"];
const UNKNOWN_SUBJECT = "00000000-0000-0000-0000-000000000000";

const EMPTY = { all: "historyEmpty", unread: "unreadEmpty", hidden: "hiddenEmpty" } as const;

type SubjectOption = { id: string; name: string; slug: string };

export function ProgressHistory({
  history,
  mode,
  subject,
  page,
  view,
  unread,
  subjects,
  fixture = false,
}: {
  history: ProgressHistory;
  mode: ProgressMode;
  subject: string;
  page: number;
  view: ProgressHistoryView;
  /** Unread results when these rows were read. */
  unread: number;
  subjects: SubjectOption[];
  /** Sample rows only. The signed-in page always asks the server for one page. */
  fixture?: boolean;
}) {
  const t = useTranslations("student.progress");
  const locale = useLocale();
  const initial = { mode, subject, page, view };
  const { count: liveUnread, setCount } = useStudentResultsUnread();
  const [sampleUnread, setSampleUnread] = useState(unread);
  const unreadCount = fixture ? sampleUnread : liveUnread;
  const sample = useRef(history.items);
  const hiddenIds = useRef(new Set<string>());
  const [query, setQuery] = useState<ProgressQuery>(initial);
  const [rows, setRows] = useState<ProgressHistory>(() => (fixture ? filterFixture(history.items, initial, new Set()) : history));
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState("");
  const request = useRef(0);
  const shown = useRef<ProgressQuery>(initial);

  const load = useCallback(async (next: ProgressQuery, id: number) => {
    if (fixture) {
      if (id !== request.current) return null;
      return filterFixture(sample.current, next, hiddenIds.current);
    }
    const match = subjects.find((item) => item.slug === next.subject);
    const result = await fetchProgressHistoryAction({
      mode: next.mode,
      subjectId: next.subject ? match?.id ?? UNKNOWN_SUBJECT : null,
      page: next.page,
      view: next.view,
    });
    if (id !== request.current) return null;
    return result.status === "ok" ? result.data : false;
  }, [fixture, subjects]);

  const apply = useCallback(async (next: ProgressQuery, historyMode: "push" | "replace" | "none") => {
    const id = ++request.current;
    setQuery(next);
    setPending(true);
    const href = locationHref(next);
    if (historyMode === "push") window.history.pushState(null, "", href);
    if (historyMode === "replace") window.history.replaceState(null, "", href);
    const data = await load(next, id);
    if (id !== request.current || data === null) return;
    setPending(false);
    if (data) {
      setRows(data);
      shown.current = next;
      setNotice(data.items.length === 0 ? t(EMPTY[next.view]) : t("historyUpdated", { count: data.total }));
      return;
    }
    setQuery(shown.current);
    window.history.replaceState(null, "", locationHref(shown.current));
    setNotice(t("historyError"));
  }, [load, t]);

  const changeVisibility = useCallback(async (attemptId: string, hide: boolean) => {
    const id = ++request.current;
    setPending(true);
    if (fixture) {
      if (hide) hiddenIds.current.add(attemptId);
      else hiddenIds.current.delete(attemptId);
    } else {
      const result = await setProgressHistoryHiddenAction({ attemptId, hidden: hide });
      if (id !== request.current) return;
      if (result.status !== "ok") {
        setPending(false);
        setNotice(result.status === "forbidden" ? t("hideForbidden") : result.status === "unavailable" ? t("hideUnavailable") : t("hideError"));
        return;
      }
    }
    let next = query;
    let data = await load(next, id);
    if (id !== request.current || data === null) return;
    if (data && data.items.length === 0 && next.page > 1) {
      next = progressQueryAfter(next, { page: next.page - 1 }, "page");
      window.history.replaceState(null, "", locationHref(next));
      data = await load(next, id);
      if (id !== request.current || data === null) return;
    }
    setPending(false);
    if (!data) {
      setNotice(t("hideError"));
      return;
    }
    setQuery(next);
    setRows(data);
    shown.current = next;
    setNotice(data.items.length === 0 ? t(EMPTY[next.view]) : t("historyUpdated", { count: data.total }));
  }, [fixture, load, query, t]);

  // A result was opened, released or marked as read since these rows were read: read the same page again.
  const seenUnread = useRef(unread);
  useEffect(() => {
    if (fixture || seenUnread.current === liveUnread) return;
    seenUnread.current = liveUnread;
    const id = ++request.current;
    void load(shown.current, id).then((data) => {
      if (data && id === request.current) setRows(data);
    });
  }, [fixture, liveUnread, load]);

  const markAllRead = async () => {
    setPending(true);
    const result = fixture ? { ok: true as const, remaining: 0 } : await markAllResultsViewedAction();
    setPending(false);
    if (!result.ok) {
      setNotice(t("markAllError"));
      return;
    }
    if (fixture) {
      sample.current = sample.current.map((item) => ({ ...item, resultUnread: false }));
      setSampleUnread(0);
    } else {
      seenUnread.current = result.remaining;
      setCount(result.remaining);
    }
    setRows((current) => ({ ...current, items: current.items.map((item) => ({ ...item, resultUnread: false })) }));
    await apply({ ...query, page: query.view === "unread" ? 1 : query.page }, "replace");
    setNotice(t("markAllDone"));
  };

  useEffect(() => {
    const onPop = () => {
      const params = new URLSearchParams(window.location.search);
      void apply({
        mode: parseProgressMode(params.get("mode") ?? undefined),
        subject: params.get("subject") ?? "",
        page: parseProgressPage(params.get("page") ?? undefined),
        view: parseProgressView(params.get("history") ?? undefined),
      }, "none");
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [apply]);

  const pages = Math.max(1, Math.ceil(rows.total / (rows.limit || PROGRESS_PAGE_SIZE)));
  const filtered = query.mode !== "all" || query.subject !== "" || query.view === "unread";
  const from = rows.total === 0 ? 0 : rows.offset + 1;
  const to = rows.offset + rows.items.length;

  const percent = (value: number | null) => (value === null ? t("none") : t("percent", { value: formatNumber(value, locale) }));

  return (
    <section className={styles.history} aria-busy={pending}>
      <div className={styles.historyHead}>
        <h2>
          {t(query.view === "hidden" ? "hiddenTitle" : "historyTitle")}
          {unreadCount > 0 ? (
            <span className={styles.unreadCount} data-testid="history-unread-count">{t("unreadCount", { count: unreadCount })}</span>
          ) : null}
        </h2>
        <div className={styles.historyActions}>
          {unreadCount > 0 ? (
            <Button variant="secondary" className={`${styles.compact} !min-h-9`} disabled={pending} onClick={() => void markAllRead()}>
              <CheckCheck size={16} aria-hidden="true" />
              {t("markAllRead")}
            </Button>
          ) : null}
          <Button
            variant="secondary"
            className={`${styles.compact} !min-h-9`}
            onClick={() => void apply(progressQueryAfter(query, { view: query.view === "hidden" ? "all" : "hidden" }, "filter"), "push")}
          >
            {query.view === "hidden" ? <History size={16} aria-hidden="true" /> : <EyeOff size={16} aria-hidden="true" />}
            {t(query.view === "hidden" ? "showVisible" : "showHidden")}
          </Button>
        </div>
      </div>
      <p className={styles.note}>{t(query.view === "unread" ? "unreadNote" : "hiddenNote")}</p>
      <div className={styles.toolbar}>
        <div className={styles.chips} role="group" aria-label={t("modesLabel")}>
          <button
            type="button"
            className={styles.chip}
            aria-pressed={query.view === "unread"}
            onClick={() => void apply(progressQueryAfter(query, { view: query.view === "unread" ? "all" : "unread" }, "filter"), "push")}
          >
            {t("filter_unread")}
          </button>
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
          <Button variant="ghost" className={`${styles.compact} !min-h-9`} onClick={() => void apply({ mode: "all", subject: "", page: 1, view: query.view === "hidden" ? "hidden" : "all" }, "push")}>
            {t("clear")}
          </Button>
        ) : null}
      </div>
      <p className={pending ? styles.status : styles.live} role="status">{pending ? t("updating") : notice}</p>
      {rows.items.length === 0 ? <p className={styles.note}>{t(EMPTY[query.view])}</p> : (
        <ul className={pending ? styles.listPending : styles.attemptList}>
          {rows.items.map((item) => (
            <li
              key={item.id}
              className={item.resultUnread ? styles.attemptNew : styles.attempt}
              data-new-result={item.resultUnread ? "true" : "false"}
            >
              <h3>
                {item.subjectName}
                {item.resultUnread ? (
                  <span className={styles.newResultLabel}>{t("historyNewResult")}</span>
                ) : null}
              </h3>
              <p className={styles.meta}>{item.theory ? t("historyTheory") : item.theoryPart ? t("historyFullPaper") : t(progressModeLabelKey(item.learningMode, item.feedbackMode))}</p>
              <p className={styles.meta}>{item.submittedAt ? formatDate(item.submittedAt, locale) : t("none")}</p>
              <div className={styles.score}>
                <Score label={t(item.theory ? "scoreTheory" : "scoreObjective")} value={item.awaitingAssessment ? t("awaitingAssessment") : percent(item.percentage)} />
                {item.theoryPart ? <Score label={t("scoreTheory")} value={item.theoryPart.percentage === null ? t("awaitingAssessment") : percent(item.theoryPart.percentage)} /> : null}
              </div>
              <div className={styles.rowActions}>
                <Button href={item.href} variant="secondary" className={`${styles.compact} !min-h-9`}>{t("results")}</Button>
                <RowMenu
                  label={t("rowActions", { subject: item.subjectName })}
                  actionLabel={item.hidden || query.view === "hidden" ? t("restore") : t("hide")}
                  disabled={pending}
                  onSelect={() => void changeVisibility(item.id, !(item.hidden || query.view === "hidden"))}
                />
              </div>
            </li>
          ))}
        </ul>
      )}
      <div className={styles.pager}>
        {query.page > 1 ? (
          <Button variant="secondary" className={`${styles.compact} !min-h-9`} onClick={() => void apply(progressQueryAfter(query, { page: query.page - 1 }, "page"), "push")}><ChevronLeft size={16} aria-hidden="true" />{t("previous")}</Button>
        ) : <span />}
        <span>{t("page", { page: query.page, pages })} · {t("historyRange", { from, to, total: rows.total })}</span>
        {query.page < pages ? (
          <Button variant="secondary" className={`${styles.compact} !min-h-9`} onClick={() => void apply(progressQueryAfter(query, { page: query.page + 1 }, "page"), "push")}>{t("next")}<ChevronRight size={16} aria-hidden="true" /></Button>
        ) : <span />}
      </div>
    </section>
  );
}

function Score({ label, value }: { label: string; value: string }) {
  return <p>{value}<span>{label}</span></p>;
}

function RowMenu({
  label,
  actionLabel,
  disabled,
  onSelect,
}: {
  label: string;
  actionLabel: string;
  disabled: boolean;
  onSelect: () => void;
}) {
  const [open, setOpen] = useState(false);
  const menuId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const itemRef = useRef<HTMLButtonElement>(null);

  const close = useCallback((restoreFocus: boolean) => {
    setOpen(false);
    if (restoreFocus) buttonRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!open) return;
    itemRef.current?.focus();
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        close(true);
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [close, open]);

  return (
    <div ref={rootRef} className={styles.menu}>
      <button
        ref={buttonRef}
        type="button"
        className={styles.menuButton}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={menuId}
        aria-label={label}
        disabled={disabled}
        onClick={() => setOpen((value) => !value)}
      >
        <MoreHorizontal aria-hidden="true" size={16} />
      </button>
      {open ? (
        <div id={menuId} role="menu" className={styles.menuPanel}>
          <button
            ref={itemRef}
            type="button"
            role="menuitem"
            className={styles.menuItem}
            onClick={() => {
              setOpen(false);
              onSelect();
            }}
          >
            {actionLabel}
          </button>
        </div>
      ) : null}
    </div>
  );
}

function locationHref(query: ProgressQuery) {
  const params = new URLSearchParams(window.location.search);
  params.delete("mode");
  params.delete("subject");
  params.delete("page");
  params.delete("history");
  const next = new URLSearchParams(progressSearch(query));
  next.forEach((value, key) => params.set(key, value));
  const text = params.toString();
  return text ? `${window.location.pathname}?${text}` : window.location.pathname;
}

function filterFixture(items: ProgressHistoryItem[], query: ProgressQuery, hiddenIds: Set<string>): ProgressHistory {
  const matched = items.filter((item) => {
    const hidden = hiddenIds.has(item.id);
    if (query.view === "unread" ? !item.resultUnread : query.view === "hidden" ? !hidden : hidden) return false;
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
