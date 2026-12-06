"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";

import { createFilterNavigationProgress } from "@/components/feedback/filter-navigation-progress";
import { Select } from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { StartPaperButton } from "./start-paper-button";
import { pastPaperAttemptHref } from "@/lib/student/past-papers/links";
import { buildExamCatalogueEntries } from "@/lib/student/past-papers/full-exam-pairing";
import type { StudentExamPaper } from "@/lib/student/past-papers/types";
import { studentRoutes } from "@/lib/constants/routes";
import { filterExamPapersBySearch } from "@/lib/content/exam-paper-search";
import styles from "@/components/student/past-papers/student-exams.module.css";

type Result =
  | {
      status: "ok";
      entitled: boolean;
      papers: StudentExamPaper[];
      fullExamPairs?: Array<{ id: string; objectivePaperId: string; theoryPaperId: string }>;
    }
  | { status: "unavailable" | "error" };

const FORMAT_OPTIONS = ["", "objective", "theory", "mixed"] as const;
const EMPTY_PAPERS: StudentExamPaper[] = [];

const BLOCK_REASON_KEYS = [
  "unpublished_members",
  "not_ready",
  "incomplete",
  "selection_rule",
  "not_published",
  "inactive_subject",
  "unsupported",
  "not_found",
] as const;

function buildHref(params: URLSearchParams) {
  const query = params.toString();
  return query ? `${studentRoutes.exams}?${query}` : studentRoutes.exams;
}

function blockedLabel(
  t: ReturnType<typeof useTranslations<"student.exams">>,
  entitled: boolean,
  reason: string | null | undefined,
) {
  if (!entitled) return t("accessRequired");
  if (reason && (BLOCK_REASON_KEYS as readonly string[]).includes(reason)) {
    return t(`blockReasons.${reason}` as "blockReasons.not_ready");
  }
  return t("notReady");
}

export function StudentExamsView({
  result,
  ranking = null,
}: {
  result: Result;
  ranking?: { participate: boolean; nickname: string | null } | null;
}) {
  const t = useTranslations("student.exams");
  const router = useRouter();
  const [, startTransition] = useTransition();
  const params = useSearchParams();
  const subject = params.get("subject") ?? "";
  const year = params.get("year") ?? "";
  const type = params.get("type") ?? "";
  const urlQ = params.get("q") ?? "";
  const inputRef = useRef<HTMLInputElement | null>(null);
  const progressRef = useRef<ReturnType<typeof createFilterNavigationProgress> | null>(null);
  if (!progressRef.current) progressRef.current = createFilterNavigationProgress("student-exam-filters");
  const [query, setQuery] = useState(urlQ);
  const [querySource, setQuerySource] = useState(urlQ);
  const currentHref = buildHref(params);

  if (urlQ !== querySource) {
    setQuerySource(urlQ);
    setQuery(urlQ);
  }

  const navigateFilters = (updates: Record<string, string | null>, replaceAll = false) => {
    const next = replaceAll ? new URLSearchParams() : new URLSearchParams(params.toString());
    if (!replaceAll) {
      for (const [key, value] of Object.entries(updates)) {
        if (value) next.set(key, value);
        else next.delete(key);
      }
    }
    const href = buildHref(next);
    if (href === currentHref) return;
    const progress = progressRef.current!;
    const { accepted, requestId } = progress.begin(href);
    if (!accepted) return;
    startTransition(() => {
      if (!progress.isCurrent(requestId)) return;
      router.replace(href);
    });
  };

  useEffect(() => {
    progressRef.current?.completeIfMatched(currentHref);
  }, [currentHref]);

  useEffect(() => () => progressRef.current?.dispose(), []);

  useEffect(() => {
    const trimmed = query.replace(/\s+/g, " ").trim().slice(0, 100);
    if (trimmed === urlQ) return;
    const timer = window.setTimeout(() => {
      navigateFilters({ q: trimmed || null });
      queueMicrotask(() => inputRef.current?.focus());
    }, 300);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- sync search into the URL only
  }, [query, urlQ]);

  const authorisedPapers = result.status === "ok" ? result.papers : EMPTY_PAPERS;
  const subjects = useMemo(
    () =>
      [...new Map(authorisedPapers.map((p) => [p.subjectSlug, { value: p.subjectSlug, label: p.subjectName }])).values()].sort(
        (a, b) => a.label.localeCompare(b.label),
      ),
    [authorisedPapers],
  );
  const years = useMemo(
    () => [...new Set(authorisedPapers.map((p) => p.year).filter((x): x is number => x !== null))].sort((a, b) => b - a),
    [authorisedPapers],
  );

  if (result.status !== "ok") {
    return (
      <div className={styles.page}>
        <header>
          <h1>{t("title")}</h1>
          <p>{t("description")}</p>
        </header>
        <section className={styles.state} role={result.status === "error" ? "alert" : undefined}>
          <h2>{t(result.status === "error" ? "errorTitle" : "unavailableTitle")}</h2>
          <p>{t(result.status === "error" ? "errorBody" : "unavailableBody")}</p>
        </section>
      </div>
    );
  }

  const structurallyFiltered = result.papers.filter(
    (p) => (!subject || p.subjectSlug === subject) && (!year || String(p.year) === year) && (!type || p.paperType === type),
  );
  const papers = filterExamPapersBySearch(structurallyFiltered, urlQ);
  const catalogueEntries = buildExamCatalogueEntries(papers, result.fullExamPairs ?? []);
  const hasFilters = Boolean(subject || year || type || urlQ);

  return (
    <div className={styles.page}>
      <header className={styles.head}>
        <div>
          <h1>{t("title")}</h1>
          <p>{t("description")}</p>
        </div>
      </header>
      <section className={styles.filters} aria-label={t("filters")}>
        <div className={styles.filterPrimary}>
          <label className={styles.searchField}>
            <span>{t("search")}</span>
            <input
              ref={inputRef}
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t("searchPlaceholder")}
              maxLength={100}
              autoComplete="off"
            />
          </label>
          <label>
            <span>{t("subject")}</span>
            <Select value={subject} onChange={(e) => navigateFilters({ subject: e.target.value || null })}>
              <option value="">{t("allSubjects")}</option>
              {subjects.map((x) => (
                <option key={x.value} value={x.value}>
                  {x.label}
                </option>
              ))}
            </Select>
          </label>
          <label>
            <span>{t("year")}</span>
            <Select value={year} onChange={(e) => navigateFilters({ year: e.target.value || null })}>
              <option value="">{t("allYears")}</option>
              {years.map((x) => (
                <option key={x} value={String(x)}>
                  {x}
                </option>
              ))}
            </Select>
          </label>
          {hasFilters ? (
            <Button variant="ghost" onClick={() => navigateFilters({}, true)}>
              {t("clear")}
            </Button>
          ) : null}
        </div>
        <div className={styles.filterFooter}>
          <div className={styles.formatSwitch} role="group" aria-label={t("formatFilter")}>
            {FORMAT_OPTIONS.map((value) => {
              const active = type === value;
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
                  className={styles.formatSwitchBtn}
                  data-active={active || undefined}
                  aria-pressed={active}
                  onClick={() => {
                    if (type === value) return;
                    navigateFilters({ type: value || null });
                  }}
                >
                  {label}
                </button>
              );
            })}
          </div>
          {result.entitled ? (
            <p className={styles.resultCount} aria-live="polite">
              {t("resultCount", { count: catalogueEntries.length })}
            </p>
          ) : null}
        </div>
      </section>
      {!result.entitled ? (
        <section className={styles.state}>
          <h2>{t("accessTitle")}</h2>
          <p>{t("accessBody")}</p>
          <Button href={studentRoutes.plans}>{t("viewPlans")}</Button>
        </section>
      ) : null}
      {catalogueEntries.length === 0 ? (
        <section className={styles.state}>
          <h2>{t("emptyTitle")}</h2>
          <p>{urlQ ? t("emptySearchBody") : t("emptyBody")}</p>
          {urlQ ? (
            <Button
              variant="secondary"
              onClick={() => {
                setQuery("");
                navigateFilters({ q: null });
              }}
            >
              {t("clearSearch")}
            </Button>
          ) : hasFilters ? (
            <Button variant="secondary" onClick={() => navigateFilters({}, true)}>
              {t("clear")}
            </Button>
          ) : null}
        </section>
      ) : (
        <>
          <ul className={styles.list}>
            {catalogueEntries.map((entry) => {
              if (entry.kind === "full_exam") {
                const { objective, theory } = entry;
                const resume = objective.resumeAttemptId || theory.resumeAttemptId;
                const pairReason = !objective.startable
                  ? objective.reason
                  : !theory.startable
                    ? theory.reason
                    : null;
                return (
                  <li key={entry.key} className={styles.paper} data-testid="full-exam-card">
                    <div>
                      <h2 className={styles.subject}>
                        {entry.subjectName}
                        {entry.year ? ` · ${entry.year}` : ""}
                      </h2>
                      <p className={styles.meta}>
                        <span className={styles.typeBadge} data-type="objective">
                          {t("types.objective")}
                        </span>
                        <span>
                          {t("cardMeta", {
                            count: objective.questionCount,
                            duration: objective.durationMinutes ?? "—",
                          })}
                        </span>
                      </p>
                      <p className={styles.meta}>
                        <span className={styles.typeBadge} data-type="theory">
                          {t("types.theory")}
                        </span>
                        <span>
                          {t("cardMeta", {
                            count: theory.questionCount,
                            duration: theory.durationMinutes ?? "—",
                          })}
                        </span>
                      </p>
                    </div>
                    <div className={styles.fullExamActions}>
                      {resume ? (
                        <Button href={pastPaperAttemptHref(resume)}>{t("resume")}</Button>
                      ) : result.entitled && objective.startable && theory.startable && objective.durationMinutes && theory.durationMinutes ? (
                        <>
                          <StartPaperButton
                            paperId={objective.id}
                            label={t("startFullExam")}
                            duration={(objective.durationMinutes ?? 0) + (theory.durationMinutes ?? 0)}
                            instructions={null}
                            paperType="objective"
                            ranking={ranking}
                            followOnTheoryPaperId={theory.id}
                          />
                          <StartPaperButton
                            paperId={objective.id}
                            label={t("startObjectiveOnly")}
                            duration={objective.durationMinutes}
                            instructions={null}
                            paperType="objective"
                            ranking={ranking}
                          />
                          <StartPaperButton
                            paperId={theory.id}
                            label={t("startTheoryOnly")}
                            duration={theory.durationMinutes}
                            instructions={null}
                            paperType="theory"
                            ranking={ranking}
                          />
                        </>
                      ) : (
                        <span title={pairReason ?? undefined}>{blockedLabel(t, result.entitled, pairReason)}</span>
                      )}
                    </div>
                  </li>
                );
              }

              const p = entry.paper;
              const typeLabel =
                p.paperType === "theory"
                  ? t("types.theory")
                  : p.paperType === "objective"
                    ? t("types.objective")
                    : p.paperType === "mixed"
                      ? t("types.mixed")
                      : null;
              return (
                <li key={p.id} className={styles.paper}>
                  <div>
                    <h2 className={styles.subject}>{p.subjectName}</h2>
                    <p className={styles.year}>{p.year ?? "—"}</p>
                    <p className={styles.meta}>
                      {typeLabel ? (
                        <span className={styles.typeBadge} data-type={p.paperType}>
                          {typeLabel}
                        </span>
                      ) : null}
                      <span>
                        {t("cardMeta", {
                          count: p.questionCount,
                          duration: p.durationMinutes ?? "—",
                        })}
                      </span>
                    </p>
                  </div>
                  <div className={styles.action}>
                    {p.resumeAttemptId ? (
                      <Button href={pastPaperAttemptHref(p.resumeAttemptId)}>{t("resume")}</Button>
                    ) : result.entitled && p.startable && p.durationMinutes ? (
                      <StartPaperButton
                        paperId={p.id}
                        label={t("start")}
                        duration={p.durationMinutes}
                        instructions={null}
                        paperType={p.paperType ?? "objective"}
                        ranking={ranking}
                      />
                    ) : (
                      <span title={p.reason ?? undefined}>{blockedLabel(t, result.entitled, p.reason)}</span>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </>
      )}
      <p className={styles.mobileHint}>
        {t("mobileHint")} <Link href={studentRoutes.subjects}>{t("browseSubjects")}</Link>
      </p>
    </div>
  );
}
