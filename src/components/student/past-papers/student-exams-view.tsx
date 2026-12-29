"use client";

import Link from "next/link";
import { ArrowDownWideNarrow, ArrowUpNarrowWide } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState, useTransition } from "react";

import { createFilterNavigationProgress } from "@/components/feedback/filter-navigation-progress";
import { Select } from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { StartPaperButton } from "./start-paper-button";
import { pastPaperAttemptHref } from "@/lib/student/past-papers/links";
import {
  EXAM_CATALOGUE_SESSIONS,
  EXAM_CATALOGUE_SORTS,
  EXAM_CATALOGUE_TYPES,
  paginationItems,
  type ExamCataloguePage,
  type ExamCatalogueQuery,
} from "@/lib/student/past-papers/exam-catalogue-page";
import { studentRoutes } from "@/lib/constants/routes";
import type { CatalogueEntry, StudentExamPaperWithMatch } from "@/lib/student/past-papers/full-exam-pairing";
import { isPracticeMaterial } from "@/lib/content/paper-source";
import { cn } from "@/utils/cn";
import styles from "@/components/student/past-papers/student-exams.module.css";

export type StudentExamsCatalogue =
  | ({ status: "ok"; entitled: boolean } & ExamCataloguePage)
  | { status: "unavailable" | "error" };

type Ranking = { participate: boolean; nickname: string | null } | null;
type T = ReturnType<typeof useTranslations<"student.exams">>;

const FORMAT_OPTIONS = ["", ...EXAM_CATALOGUE_TYPES] as const;
const SESSION_OPTIONS = ["", ...EXAM_CATALOGUE_SESSIONS] as const;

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

function blockedLabel(t: T, entitled: boolean, reason: string | null | undefined) {
  if (!entitled) return t("accessRequired");
  if (reason && (BLOCK_REASON_KEYS as readonly string[]).includes(reason)) {
    return t(`blockReasons.${reason}` as "blockReasons.not_ready");
  }
  return t("notReady");
}

function sessionLabel(t: T, session: string | null | undefined) {
  if (session === "may_june" || session === "nov_dec" || session === "custom") return t(`sessionCard.${session}`);
  return t("sessionCard.unknown");
}

function typeLabel(t: T, paperType: string | null | undefined) {
  if (paperType === "objective" || paperType === "theory") return t(`types.${paperType}`);
  return null;
}

const COMPONENT_KEYS = ["p1_part_a", "p1_part_b", "p1_complete", "p2_complete", "objective", "theory", "practical"] as const;

function componentDisplayLabel(t: T, componentKey: string, fallback: string) {
  return (COMPONENT_KEYS as readonly string[]).includes(componentKey)
    ? t(`componentKeys.${componentKey as (typeof COMPONENT_KEYS)[number]}`)
    : fallback;
}

function minutes(value: number | null | undefined) {
  return value ?? "—";
}

function PaperDetails({ t, paper }: { t: T; paper: StudentExamPaperWithMatch }) {
  return (
    <ul className={styles.details}>
      <li>{t("cardMeta", { count: paper.questionCount, duration: minutes(paper.durationMinutes) })}</li>
      {paper.answerCount ? <li>{t("previewAnswerCount", { count: paper.answerCount })}</li> : null}
    </ul>
  );
}

function ResumeLink({ t, attemptId }: { t: T; attemptId: string }) {
  return (
    <Link className={styles.cardPrimary} href={pastPaperAttemptHref(attemptId)} data-testid="exam-card-resume">
      {t("resume")}
    </Link>
  );
}

type FullExamStart = {
  paperId: string;
  duration: number;
  paperType: string;
  followOnTheoryPaperId?: string;
  scope?: "objective" | "theory";
};

/**
 * Practice adaptations, independent sets and single-component publications are labelled so
 * they are never mistaken for a complete official paper.
 */
function ProvenanceNote({ t, paper }: { t: T; paper: StudentExamPaperWithMatch }) {
  const practice = isPracticeMaterial(paper.sourceClassification);
  if (!practice && !paper.componentOnly) return null;
  return (
    <>
      {practice ? (
        <p className={styles.provenance} data-testid="exam-card-provenance">
          {t(`provenance.${paper.sourceClassification as "practice_adaptation"}`)}
        </p>
      ) : null}
      {paper.componentOnly ? (
        <p className={styles.provenance} data-testid="exam-card-component">
          {t("provenance.component")}
        </p>
      ) : null}
    </>
  );
}

function rankingExclusion(paper: StudentExamPaperWithMatch, scoped = false): "component" | "practice" | "section" | null {
  if (paper.componentOnly) return "component";
  if (isPracticeMaterial(paper.sourceClassification)) return "practice";
  return scoped ? "section" : null;
}

function FullExamCard({
  t,
  subjectName,
  year,
  session,
  provenancePaper,
  objective,
  theory,
  resume,
  blockedReason,
  canStart,
  full,
  objectiveOnly,
  theoryOnly,
  entitled,
  ranking,
}: {
  t: T;
  subjectName: string;
  year: number | null;
  session: string | null | undefined;
  provenancePaper: StudentExamPaperWithMatch;
  objective: { count: number; duration: number | null | undefined };
  theory: { count: number; duration: number | null | undefined };
  resume: string | null;
  blockedReason: string | null;
  canStart: boolean;
  full: FullExamStart | null;
  objectiveOnly: FullExamStart | null;
  theoryOnly: FullExamStart | null;
  entitled: boolean;
  ranking: Ranking;
}) {
  return (
    <li className={styles.card} data-testid="full-exam-card" data-session={session ?? "unknown"}>
        <div className={styles.cardInfo}>
      <div className={styles.cardHead}>
        <h2 className={styles.subject}>{subjectName}</h2>
        <span className={styles.typeBadge} data-type="full">{t("types.full")}</span>
      </div>
      <p className={styles.sitting} data-testid="exam-card-sitting">
        {year || "—"} · {sessionLabel(t, session)}
      </p>
      <ProvenanceNote t={t} paper={provenancePaper} />
      <ul className={styles.details}>
        <li>
          <span className={styles.detailLabel}>{t("types.objective")}</span>
          <span>
            {objective.duration != null
              ? t("cardMeta", { count: objective.count, duration: minutes(objective.duration) })
              : t("questionsOnly", { count: objective.count })}
          </span>
        </li>
        <li>
          <span className={styles.detailLabel}>{t("types.theory")}</span>
          <span>
            {theory.duration != null
              ? t("cardMeta", { count: theory.count, duration: minutes(theory.duration) })
              : t("questionsOnly", { count: theory.count })}
          </span>
        </li>
      </ul>
      {resume ? <p className={styles.inProgress}>{t("inProgress")}</p> : null}
      </div>
        <div className={styles.cardActions}>
        {resume ? (
          <ResumeLink t={t} attemptId={resume} />
        ) : canStart && full ? (
          <>
            <StartPaperButton
              paperId={full.paperId}
              label={t("startFullExam")}
              duration={full.duration}
              instructions={provenancePaper.instructions}
              questionCount={provenancePaper.questionCount}
              answerCount={provenancePaper.answerCount}
              selectionSections={provenancePaper.selectionSections}
              paperType={full.paperType}
              ranking={ranking}
              rankingExcluded={rankingExclusion(provenancePaper)}
              followOnTheoryPaperId={full.followOnTheoryPaperId ?? null}
              triggerClassName={styles.cardPrimary}
              testId="exam-card-start-full"
            />
            {objectiveOnly || theoryOnly ? (
              <div className={styles.cardSecondaryRow}>
                {objectiveOnly ? (
                  <StartPaperButton
                    paperId={objectiveOnly.paperId}
                    label={t("startObjectiveOnly")}
                    duration={objectiveOnly.duration}
                    instructions={provenancePaper.instructions}
                    paperType={objectiveOnly.paperType}
                    ranking={ranking}
                    rankingExcluded={rankingExclusion(provenancePaper, Boolean(objectiveOnly.scope))}
                    scope={objectiveOnly.scope ?? null}
                    triggerClassName={styles.cardSecondary}
                    testId="exam-card-start-objective"
                  />
                ) : null}
                {theoryOnly ? (
                  <StartPaperButton
                    paperId={theoryOnly.paperId}
                    label={t("startTheoryOnly")}
                    duration={theoryOnly.duration}
                    instructions={provenancePaper.instructions}
                    paperType={theoryOnly.paperType}
                    ranking={ranking}
                    rankingExcluded={rankingExclusion(provenancePaper, Boolean(theoryOnly.scope))}
                    scope={theoryOnly.scope ?? null}
                    triggerClassName={styles.cardSecondary}
                    testId="exam-card-start-theory"
                  />
                ) : null}
              </div>
            ) : null}
          </>
        ) : (
          <p className={styles.blocked} title={blockedReason ?? undefined}>
            {blockedLabel(t, entitled, blockedReason)}
          </p>
        )}
      </div>
    </li>
  );
}

function ExamCard({
  t,
  entry,
  entitled,
  ranking,
}: {
  t: T;
  entry: CatalogueEntry;
  entitled: boolean;
  ranking: Ranking;
}) {
  if (entry.kind === "component_exam") {
    const objectives = entry.components.filter((component) => component.paper.paperType === "objective");
    const theories = entry.components.filter((component) => component.paper.paperType === "theory");
    const first = entry.components[0]?.paper;
    const resume = entry.components.map((component) => component.paper.resumeAttemptId).find(Boolean) ?? null;
    const blocked = entry.components.find((component) => !component.paper.startable)?.paper.reason ?? null;
    const canStart = Boolean(entry.complete && entitled && first && entry.components.every((component) => component.paper.startable && component.paper.durationMinutes));
    return (
      <li className={styles.card} data-testid="full-exam-card" data-session={first?.session ?? "unknown"}>
        <div className={styles.cardInfo}>
        <div className={styles.cardHead}>
          <h2 className={styles.subject}>{entry.subjectName}</h2>
          <span className={styles.typeBadge} data-type="full">{entry.complete ? t("types.full") : t("incompleteGroup")}</span>
        </div>
        <p className={styles.sitting} data-testid="exam-card-sitting">
          {entry.year || "—"} · {sessionLabel(t, first?.session)}
        </p>
        {first ? <ProvenanceNote t={t} paper={first} /> : null}
        <ul className={styles.details}>
          {entry.components.map((component) => (
            <li key={component.componentKey}>
              <span className={styles.detailLabel}>{componentDisplayLabel(t, component.componentKey, component.componentLabel)}</span>
              <span>
                <abbr title={[
                  component.componentKey === "p1_part_b" ? t("literatureObjective") : typeLabel(t, component.paper.paperType),
                  t("questionsOnly", { count: component.paper.questionCount }),
                  component.paper.durationMinutes != null && t("componentDuration", { duration: component.paper.durationMinutes }),
                  component.paper.answerCount && t("previewAnswerCount", { count: component.paper.answerCount }),
                ].filter(Boolean).join(" · ")}>
                  {t("compactQuestions", { count: component.paper.questionCount })}
                  {component.paper.durationMinutes != null && <>{" · "}{t("componentDurationShort", { duration: component.paper.durationMinutes })}</>}
                  {component.paper.answerCount ? <>{" · "}{t("compactAnswer", { count: component.paper.answerCount })}</> : null}
                </abbr>
              </span>
            </li>
          ))}
        </ul>
        {resume ? <p className={styles.inProgress}>{t("inProgress")}</p> : null}
        </div>
        <div className={styles.cardActions}>
          {resume ? (
            <ResumeLink t={t} attemptId={resume} />
          ) : entitled && first ? (
            <>
              {canStart ? (
                <StartPaperButton
                  paperId={first.id}
                  label={t("startFullExam")}
                  duration={entry.components.reduce((sum, component) => sum + (component.paper.durationMinutes ?? 0), 0)}
                  instructions={first.instructions}
                  questionCount={first.questionCount}
                  answerCount={first.answerCount}
                  selectionSections={first.selectionSections}
                  paperType={first.paperType ?? "objective"}
                  ranking={ranking}
                  rankingExcluded="component"
                  examSitting={{ groupId: entry.groupId, mode: "full" }}
                  componentSummaries={entry.components.map((component) => ({
                    label: component.componentLabel,
                    instructions: component.paper.instructions,
                    selectionSections: component.paper.selectionSections,
                  }))}
                  triggerClassName={styles.cardPrimary}
                  testId="exam-card-start-full"
                />
              ) : (
                <p className={styles.blocked}>{t("incompleteGroup")}</p>
              )}
              <div className={styles.cardSecondaryRow}>
                {objectives.some((component) => component.paper.startable) ? (
                  <StartPaperButton
                    paperId={objectives.find((component) => component.paper.startable)!.paper.id}
                    label={t("practiseAllObjective")}
                    duration={objectives.reduce((sum, component) => sum + (component.paper.durationMinutes ?? 0), 0)}
                    instructions={objectives[0]!.paper.instructions}
                    paperType="objective"
                    ranking={ranking}
                    rankingExcluded="component"
                    examSitting={{ groupId: entry.groupId, mode: "objectives" }}
                    triggerClassName={styles.cardSecondary}
                    testId="exam-card-start-objective"
                  />
                ) : null}
                {theories[0]?.paper.startable ? (
                  <StartPaperButton
                    paperId={theories[0].paper.id}
                    label={t("startTheoryOnly")}
                    duration={theories[0].paper.durationMinutes ?? 0}
                    instructions={theories[0].paper.instructions}
                    selectionSections={theories[0].paper.selectionSections}
                    paperType="theory"
                    ranking={ranking}
                    rankingExcluded="component"
                    examSitting={{ groupId: entry.groupId, mode: "theory" }}
                    triggerClassName={styles.cardSecondary}
                    testId="exam-card-start-theory"
                  />
                ) : null}
              </div>
              {objectives.length > 1 ? (
                <div className={styles.cardSecondaryRow}>
                  {objectives.filter((component) => component.paper.startable).map((component) => (
                    <StartPaperButton
                      key={component.componentKey}
                      paperId={component.paper.id}
                      label={t("practiseComponent", { name: componentDisplayLabel(t, component.componentKey, component.componentLabel) })}
                      duration={component.paper.durationMinutes ?? 0}
                      instructions={component.paper.instructions}
                      paperType="objective"
                      ranking={ranking}
                      rankingExcluded="component"
                      examSitting={{ groupId: entry.groupId, mode: "component", componentKey: component.componentKey }}
                      triggerClassName={styles.cardSecondary}
                    />
                  ))}
                </div>
              ) : null}
            </>
          ) : (
            <p className={styles.blocked} title={blocked ?? undefined}>
              {blockedLabel(t, entitled, blocked)}
            </p>
          )}
        </div>
      </li>
    );
  }

  if (entry.kind === "full_exam") {
    const { objective, theory } = entry;
    const pairReason = !objective.startable ? objective.reason : !theory.startable ? theory.reason : null;
    return (
      <FullExamCard
        t={t}
        subjectName={entry.subjectName}
        year={entry.year}
        session={objective.session}
        provenancePaper={objective}
        objective={{ count: objective.questionCount, duration: objective.durationMinutes }}
        theory={{ count: theory.questionCount, duration: theory.durationMinutes }}
        resume={objective.resumeAttemptId || theory.resumeAttemptId}
        blockedReason={pairReason}
        canStart={Boolean(entitled && objective.startable && theory.startable && objective.durationMinutes && theory.durationMinutes)}
        full={{
          paperId: objective.id,
          duration: (objective.durationMinutes ?? 0) + (theory.durationMinutes ?? 0),
          paperType: "objective",
          followOnTheoryPaperId: theory.id,
        }}
        objectiveOnly={{ paperId: objective.id, duration: objective.durationMinutes ?? 0, paperType: "objective" }}
        theoryOnly={{ paperId: theory.id, duration: theory.durationMinutes ?? 0, paperType: "theory" }}
        entitled={entitled}
        ranking={ranking}
      />
    );
  }

  if (entry.kind === "mixed") {
    const paper = entry.paper;
    const sectionA = paper.sectionADurationMinutes;
    const sectionB = paper.sectionBDurationMinutes;
    const timed = sectionA != null && sectionB != null;
    const objectiveCount = paper.objectiveCount ?? 0;
    const theoryCount = paper.theoryCount ?? 0;
    return (
      <FullExamCard
        t={t}
        subjectName={paper.subjectName}
        year={paper.year}
        session={paper.session}
        provenancePaper={paper}
        objective={{ count: objectiveCount, duration: timed ? sectionA : null }}
        theory={{ count: theoryCount, duration: timed ? sectionB : null }}
        resume={paper.resumeAttemptId}
        blockedReason={paper.reason}
        canStart={Boolean(entitled && paper.startable && paper.durationMinutes)}
        full={{ paperId: paper.id, duration: paper.durationMinutes ?? 0, paperType: "mixed" }}
        objectiveOnly={timed && objectiveCount > 0
          ? { paperId: paper.id, duration: sectionA, paperType: "objective", scope: "objective" }
          : null}
        theoryOnly={timed && theoryCount > 0
          ? { paperId: paper.id, duration: sectionB, paperType: "theory", scope: "theory" }
          : null}
        entitled={entitled}
        ranking={ranking}
      />
    );
  }

  if (entry.kind !== "single") return null;
  const paper = entry.paper;
  const label = typeLabel(t, paper.paperType);
  return (
    <li className={styles.card} data-testid="exam-card" data-session={paper.session ?? "unknown"} data-type={paper.paperType}>
        <div className={styles.cardInfo}>
      <div className={styles.cardHead}>
        <h2 className={styles.subject}>{paper.subjectName}</h2>
        {label ? (
          <span className={styles.typeBadge} data-type={paper.paperType}>
            {label}
          </span>
        ) : null}
      </div>
      <p className={styles.sitting} data-testid="exam-card-sitting">
        {paper.year ?? "—"} · {sessionLabel(t, paper.session)}
      </p>
      <ProvenanceNote t={t} paper={paper} />
      <PaperDetails t={t} paper={paper} />
      {paper.resumeAttemptId ? <p className={styles.inProgress}>{t("inProgress")}</p> : null}
      </div>
        <div className={styles.cardActions}>
        {paper.resumeAttemptId ? (
          <ResumeLink t={t} attemptId={paper.resumeAttemptId} />
        ) : entitled && paper.startable && paper.durationMinutes ? (
          <StartPaperButton
            paperId={paper.id}
            label={t("start")}
            duration={paper.durationMinutes}
            instructions={paper.instructions}
            questionCount={paper.questionCount}
            answerCount={paper.answerCount}
            selectionSections={paper.selectionSections}
            paperType={paper.paperType ?? "objective"}
            ranking={ranking}
            rankingExcluded={rankingExclusion(paper)}
            triggerClassName={styles.cardPrimary}
            testId="exam-card-start"
          />
        ) : (
          <p className={styles.blocked} title={paper.reason ?? undefined}>
            {blockedLabel(t, entitled, paper.reason)}
          </p>
        )}
      </div>
    </li>
  );
}

export function StudentExamsView({
  catalogue,
  query,
  ranking = null,
}: {
  catalogue: StudentExamsCatalogue;
  query: ExamCatalogueQuery;
  ranking?: Ranking;
}) {
  const t = useTranslations("student.exams");
  const directionAction = query.sort === "subject"
    ? t(query.direction === "asc" ? "reverseAlphabet" : "alphabet")
    : t(query.direction === "asc" ? "newestFirst" : "oldestFirst");
  const router = useRouter();
  const [, startTransition] = useTransition();
  const params = useSearchParams();
  const urlQ = params.get("q") ?? "";
  const inputRef = useRef<HTMLInputElement | null>(null);
  const progressRef = useRef<ReturnType<typeof createFilterNavigationProgress> | null>(null);
  if (progressRef.current == null) progressRef.current = createFilterNavigationProgress("student-exam-filters");
  const [search, setSearch] = useState(urlQ);
  const [searchSource, setSearchSource] = useState(urlQ);
  const currentHref = buildHref(params);

  if (urlQ !== searchSource) {
    setSearchSource(urlQ);
    setSearch(urlQ);
  }

  const navigateFilters = (updates: Record<string, string | null>, replaceAll = false) => {
    const next = replaceAll ? new URLSearchParams() : new URLSearchParams(params.toString());
    if (!replaceAll) {
      for (const [key, value] of Object.entries(updates)) {
        if (value) next.set(key, value);
        else next.delete(key);
      }
      if (!("page" in updates)) next.delete("page");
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

  const pageHref = (page: number) => {
    const next = new URLSearchParams(params.toString());
    if (page > 1) next.set("page", String(page));
    else next.delete("page");
    return buildHref(next);
  };

  useEffect(() => {
    progressRef.current?.completeIfMatched(currentHref);
  }, [currentHref]);

  useEffect(() => () => progressRef.current?.dispose(), []);

  useEffect(() => {
    const trimmed = search.replace(/\s+/g, " ").trim().slice(0, 100);
    if (trimmed === urlQ) return;
    const timer = window.setTimeout(() => {
      navigateFilters({ q: trimmed || null });
      queueMicrotask(() => inputRef.current?.focus());
    }, 300);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- sync search into the URL only
  }, [search, urlQ]);

  if (catalogue.status !== "ok") {
    return (
      <div className={styles.page}>
        <header>
          <h1>{t("title")}</h1>
          <p>{t("description")}</p>
        </header>
        <section className={styles.state} role={catalogue.status === "error" ? "alert" : undefined}>
          <h2>{t(catalogue.status === "error" ? "errorTitle" : "unavailableTitle")}</h2>
          <p>{t(catalogue.status === "error" ? "errorBody" : "unavailableBody")}</p>
        </section>
      </div>
    );
  }

  const hasFilters = Boolean(query.subject || query.year || query.type || query.session || query.q);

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
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={t("searchPlaceholder")}
              maxLength={100}
              autoComplete="off"
            />
          </label>
          <label>
            <span>{t("subject")}</span>
            <Select value={query.subject} onChange={(e) => navigateFilters({ subject: e.target.value || null })}>
              <option value="">{t("allSubjects")}</option>
              {catalogue.subjects.map((x) => (
                <option key={x.value} value={x.value}>
                  {x.label}
                </option>
              ))}
            </Select>
          </label>
          <label>
            <span>{t("year")}</span>
            <Select value={query.year} onChange={(e) => navigateFilters({ year: e.target.value || null })}>
              <option value="">{t("allYears")}</option>
              {catalogue.years.map((x) => (
                <option key={x} value={String(x)}>
                  {x}
                </option>
              ))}
            </Select>
          </label>
          <label>
            <span>{t("sort")}</span>
            <Select
              value={query.sort}
              onChange={(e) => navigateFilters({ sort: e.target.value === "published" ? null : e.target.value, dir: null })}
              data-testid="exam-sort"
            >
              {EXAM_CATALOGUE_SORTS.map((value) => (
                <option key={value} value={value}>
                  {t(`sorts.${value}`)}
                </option>
              ))}
            </Select>
          </label>
          <button
            type="button"
            className={styles.sortDirection}
            data-testid="exam-sort-direction"
            aria-label={directionAction}
            data-tooltip={directionAction}
            onClick={() => navigateFilters({ dir: query.direction === "asc" ? "desc" : "asc" })}
          >
            {query.direction === "asc" ? <ArrowUpNarrowWide aria-hidden="true" size={20} /> : <ArrowDownWideNarrow aria-hidden="true" size={20} />}
          </button>
        </div>
        <div className={styles.filterFooter}>
          <div className={styles.pillGroups}>
            <div className={styles.formatSwitch} role="group" aria-label={t("formatFilter")}>
              {FORMAT_OPTIONS.map((value) => {
                const active = query.type === value;
                return (
                  <button
                    key={value || "all"}
                    type="button"
                    className={styles.formatSwitchBtn}
                    data-active={active || undefined}
                    aria-pressed={active}
                    onClick={() => {
                      if (query.type === value) return;
                      navigateFilters({ type: value || null });
                    }}
                  >
                    {value === "" ? t("formats.all") : t(`types.${value}`)}
                  </button>
                );
              })}
            </div>
            <div className={styles.formatSwitch} role="group" aria-label={t("sessionFilter")} data-testid="exam-session-filter">
              {SESSION_OPTIONS.map((value) => {
                const active = query.session === value;
                return (
                  <button
                    key={value || "all"}
                    type="button"
                    className={styles.formatSwitchBtn}
                    data-active={active || undefined}
                    data-session={value || "all"}
                    aria-pressed={active}
                    onClick={() => {
                      if (query.session === value) return;
                      navigateFilters({ session: value || null });
                    }}
                  >
                    {value === "" ? t("sessions.all") : t(`sessions.${value}`)}
                    <span className={styles.pillCount}>{catalogue.sessionCounts[value]}</span>
                  </button>
                );
              })}
            </div>
          </div>
          <div className={styles.filterSummary}>
            <Button variant="ghost" disabled={!hasFilters} className={!hasFilters ? styles.hiddenReset : undefined} onClick={() => navigateFilters({}, true)}>
              {t("clear")}
            </Button>
            {catalogue.entitled ? (
            <p className={styles.resultCount} aria-live="polite" data-testid="exam-result-summary">
              {catalogue.total
                ? t("showing", { from: catalogue.from, to: catalogue.to, total: catalogue.total })
                : t("resultCount", { count: 0 })}
            </p>
            ) : null}
          </div>
        </div>
      </section>
      {!catalogue.entitled ? (
        <section className={styles.state}>
          <h2>{t("accessTitle")}</h2>
          <p>{t("accessBody")}</p>
          <Button href={studentRoutes.plans}>{t("viewPlans")}</Button>
        </section>
      ) : null}
      {catalogue.entries.length === 0 ? (
        <section className={styles.state}>
          <h2>{t("emptyTitle")}</h2>
          <p>{query.q ? t("emptySearchBody") : t("emptyBody")}</p>
          {query.q ? (
            <Button
              variant="secondary"
              onClick={() => {
                setSearch("");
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
        <ul className={styles.grid} data-testid="exam-catalogue-grid">
          {catalogue.entries.map((entry) => (
            <ExamCard
              key={entry.kind === "full_exam" || entry.kind === "component_exam" ? entry.key : entry.paper.id}
              t={t}
              entry={entry}
              entitled={catalogue.entitled}
              ranking={ranking}
            />
          ))}
        </ul>
      )}
      {catalogue.totalPages > 1 ? (
        <nav className={styles.pagination} aria-label={t("pagination")} data-testid="exam-pagination">
          {catalogue.page > 1 ? (
            <Link className={styles.pageLink} href={pageHref(catalogue.page - 1)} rel="prev">
              {t("previousPage")}
            </Link>
          ) : (
            <span className={cn(styles.pageLink, styles.pageLinkDisabled)} aria-disabled="true">
              {t("previousPage")}
            </span>
          )}
          <ol className={styles.pageNumbers}>
            {paginationItems(catalogue.page, catalogue.totalPages).map((item, index) =>
              item === null ? (
                <li key={`gap-${index}`} className={styles.pageGap} aria-hidden="true">
                  …
                </li>
              ) : (
                <li key={item}>
                  {item === catalogue.page ? (
                    <span className={cn(styles.pageNumber, styles.pageNumberCurrent)} aria-current="page">
                      {item}
                    </span>
                  ) : (
                    <Link className={styles.pageNumber} href={pageHref(item)} aria-label={t("pageLabel", { page: item })}>
                      {item}
                    </Link>
                  )}
                </li>
              ),
            )}
          </ol>
          {catalogue.page < catalogue.totalPages ? (
            <Link className={styles.pageLink} href={pageHref(catalogue.page + 1)} rel="next">
              {t("nextPage")}
            </Link>
          ) : (
            <span className={cn(styles.pageLink, styles.pageLinkDisabled)} aria-disabled="true">
              {t("nextPage")}
            </span>
          )}
          <p className={styles.pageStatus}>{t("pageStatus", { page: catalogue.page, pages: catalogue.totalPages })}</p>
        </nav>
      ) : null}
    </div>
  );
}
