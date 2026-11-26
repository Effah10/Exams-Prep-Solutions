"use client";

import { ArrowLeft, CheckCircle2, ChevronDown, MinusCircle, RotateCcw, XCircle } from "lucide-react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { PracticeSessionPayload } from "@/lib/student/practice/types";
import { plainPreview } from "@/lib/content/rich-text";
import { buildResolveAssetUrl } from "@/lib/content/eps-assets";
import { studentRoutes } from "@/lib/constants/routes";
import { formatNumber } from "@/i18n/display";
import { RichContent, RichInline } from "@/components/content/rich-content";
import { StudentExamWatermark, studentExamWatermarkHost } from "@/components/student/exam/student-exam-watermark";
import { CompletionCelebration } from "@/components/student/results/completion-celebration";
import { useStudentResultsUnread } from "@/components/student/results/results-unread-provider";
import { StudentBreadcrumb } from "@/components/student/student-breadcrumb";
import { Button } from "@/components/ui/button";
import { consumeResultsCelebration } from "@/lib/student/results-celebration";
import { markResultViewedAction } from "@/lib/student/results/viewed-actions";
import { cn } from "@/utils/cn";
import styles from "@/components/student/practice/practice.module.css";

type Props = {
  subjectName: string;
  /** The subject page. */
  subjectHref: string;
  /** Practice setup for the same subject and topic; opening it never starts an attempt. */
  practiseAgainHref: string;
  subjectsHref?: string;
  dashboardHref?: string;
  session: PracticeSessionPayload;
  timingLabel?: string;
  repeatLabel?: string;
  /** Server-side profile full name for content watermarks. Never from client input. */
  watermarkName?: string;
  /** Dev/fixture only: force the one-shot celebration without sessionStorage. */
  forceCelebrate?: boolean;
  /** Dev/fixture only: keep celebration open (no auto-dismiss) for visual QA. */
  holdCelebrate?: boolean;
  /** Replace default Subjects > Subject > Results trail (e.g. Mock results). */
  breadcrumbItems?: { label: string; href?: string }[];
  backHref?: string;
  backLabel?: string;
  /** Mock results: celebration stays until View results or explicit close. */
  persistCelebrate?: boolean;
};

type ReviewFilter = "all" | "incorrect" | "unanswered";

/** Short reviews open the items that need attention; long ones start collapsed. */
const OPEN_BY_DEFAULT_UP_TO = 5;

function reviewTone(item: NonNullable<PracticeSessionPayload["review"]>[number]) {
  if (item.selection == null) return "unanswered" as const;
  if (item.isCorrect) return "correct" as const;
  return "incorrect" as const;
}

export function PracticeResultsView({
  subjectName,
  subjectHref,
  practiseAgainHref,
  subjectsHref = studentRoutes.subjects,
  dashboardHref = studentRoutes.dashboard,
  session,
  timingLabel,
  repeatLabel,
  watermarkName,
  forceCelebrate = false,
  holdCelebrate = false,
  breadcrumbItems,
  backHref,
  backLabel,
  persistCelebrate = false,
}: Props) {
  const t = useTranslations("student.practice");
  const tNav = useTranslations("student.nav");
  const locale = useLocale();
  const review = useMemo(() => session.review ?? [], [session.review]);
  const resolveAssetUrl = useMemo(
    () => (session.assetUrls ? buildResolveAssetUrl(session.assetUrls) : undefined),
    [session.assetUrls],
  );
  const correct = session.counts?.correct ?? review.filter((item) => item.isCorrect === true).length;
  const incorrect = session.counts?.incorrect ?? review.filter((item) => item.isCorrect === false).length;
  const unanswered = session.counts?.unanswered ?? review.filter((item) => item.selection == null).length;
  const total = session.questions.length;
  const percentage = session.percentage ?? 0;
  const empty = Math.max(0, total - unanswered) === 0;
  const timedOut = session.status === "auto_submitted";

  const { refresh: refreshUnread } = useStudentResultsUnread();
  const [filter, setFilter] = useState<ReviewFilter>("all");
  const [celebrateOpen, setCelebrateOpen] = useState(forceCelebrate);
  const markedViewed = useRef(false);
  const [open, setOpen] = useState<Set<string>>(
    () =>
      new Set(
        review.length <= OPEN_BY_DEFAULT_UP_TO
          ? review.filter((item) => item.isCorrect !== true).map((item) => item.attemptQuestionId)
          : [],
      ),
  );

  const markViewedOnce = useCallback(() => {
    if (markedViewed.current || session.objectiveScore == null) return;
    markedViewed.current = true;
    void markResultViewedAction(session.attemptId).then((result) => {
      if (result.ok) refreshUnread();
      else markedViewed.current = false;
    });
  }, [refreshUnread, session.attemptId, session.objectiveScore]);

  useEffect(() => {
    if (forceCelebrate) return;
    // Defer so hydration matches SSR; celebration is presentation-only.
    const timer = window.setTimeout(() => {
      const showCelebrate = consumeResultsCelebration(session.attemptId);
      setCelebrateOpen(showCelebrate);
      // Acknowledge only once results are presented — not while the completion dialog blocks review.
      if (!showCelebrate) markViewedOnce();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [forceCelebrate, markViewedOnce, session.attemptId]);

  const filtered = useMemo(() => {
    if (filter === "all") return review;
    return review.filter((item) => reviewTone(item) === filter);
  }, [filter, review]);

  const allOpen = filtered.length > 0 && filtered.every((item) => open.has(item.attemptQuestionId));

  return (
    <div className={styles.page}>
      <StudentBreadcrumb
        items={
          breadcrumbItems ?? [
            { label: tNav("subjects"), href: subjectsHref },
            { label: subjectName, href: subjectHref },
            { label: t("crumbResults") },
          ]
        }
      />
      <header className={styles.pageHead}>
        <Link href={backHref ?? subjectHref} className={styles.backLink}>
          <ArrowLeft size={14} aria-hidden="true" />
          {backLabel ?? t("backToSubject")}
        </Link>
        <h1 className={styles.title}>{t("resultsTitle", { subject: subjectName })}</h1>
        <p className={styles.meta}>
          <span className={styles.badge}>{timingLabel ?? t("untimed")}</span>
        </p>
      </header>

      <CompletionCelebration
        open={celebrateOpen}
        onDismiss={() => {
          setCelebrateOpen(false);
          markViewedOnce();
        }}
        percentage={empty ? null : percentage}
        correct={correct}
        totalQuestions={total}
        subjectName={subjectName}
        modeLabel={timingLabel ?? t("celebration.modePractice")}
        timedOut={timedOut}
        empty={empty}
        holdOpen={holdCelebrate}
        persistUntilDismissed={persistCelebrate}
      />

      <section className={cn(styles.panel, styles.scorePanel)} aria-labelledby="practice-score-heading">
        <div className={styles.scoreFigure}>
          <h2 id="practice-score-heading" className={styles.srOnly}>
            {t("scoreHeading")}
          </h2>
          <p className={styles.scoreValue} data-testid="score-percent">
            {empty
              ? "—"
              : t("percentageLine", {
                  percent: formatNumber(percentage, locale),
                  score: formatNumber(session.objectiveScore ?? correct, locale),
                  maximum: formatNumber(session.maximumScore ?? total, locale),
                })}
          </p>
          {!empty ? (
            <p className={styles.hint} data-testid="practice-paper-percentage">
              {t("practicePaperPercentage", { percent: formatNumber(percentage, locale) })}
            </p>
          ) : null}
          <p className={styles.hint}>
            {empty
              ? t("scoreEmpty")
              : t("scoreLine", { correct: formatNumber(correct, locale), total: formatNumber(total, locale) })}
          </p>
        </div>
        <div className={styles.scoreAside}>
          <dl className={styles.stats}>
            <div className={styles.stat} data-tone="correct">
              <dt>
                <CheckCircle2 size={14} aria-hidden="true" />
                {t("statusCorrect")}
              </dt>
              <dd>{formatNumber(correct, locale)}</dd>
            </div>
            <div className={styles.stat} data-tone="incorrect">
              <dt>
                <XCircle size={14} aria-hidden="true" />
                {t("statusIncorrect")}
              </dt>
              <dd>{formatNumber(incorrect, locale)}</dd>
            </div>
            <div className={styles.stat} data-tone="unanswered">
              <dt>
                <MinusCircle size={14} aria-hidden="true" />
                {t("statusUnanswered")}
              </dt>
              <dd>{formatNumber(unanswered, locale)}</dd>
            </div>
          </dl>
        </div>
        <div className={cn(styles.actions, styles.scoreActions)}>
          <Button href={practiseAgainHref}>
            <RotateCcw size={16} aria-hidden="true" />
            {repeatLabel ?? t("practiseAgain")}
          </Button>
          <Button href={subjectHref} variant="secondary">
            {t("backToSubject")}
          </Button>
          <Button href={dashboardHref} variant="ghost">
            {t("dashboardLink")}
          </Button>
        </div>
      </section>

      <section className={styles.panel} aria-labelledby="practice-review-heading">
        <div className={styles.reviewHead}>
          <h2 id="practice-review-heading" className={styles.panelTitle}>
            {t("reviewTitle")}
          </h2>
          {filtered.length > 1 ? (
            <button
              type="button"
              className={styles.secondary}
              onClick={() =>
                setOpen(
                  allOpen
                    ? new Set()
                    : new Set(filtered.map((item) => item.attemptQuestionId)),
                )
              }
            >
              {allOpen ? t("collapseAll") : t("expandAll")}
            </button>
          ) : null}
        </div>

        <div className={styles.reviewChips} role="group" aria-label={t("reviewFilterLabel")}>
          {(
            [
              ["all", review.length, t("filterAll")],
              ["incorrect", incorrect, t("filterIncorrect")],
              ["unanswered", unanswered, t("filterUnanswered")],
            ] as const
          ).map(([id, count, label]) => (
            <button
              key={id}
              type="button"
              className={styles.reviewChip}
              aria-pressed={filter === id}
              onClick={() => setFilter(id)}
            >
              {label}
              <span className={styles.reviewChipCount}>{formatNumber(count, locale)}</span>
            </button>
          ))}
        </div>

        {filtered.length === 0 ? (
          <p className={styles.hint}>{t("reviewFilterEmpty")}</p>
        ) : (
          <ol className={styles.reviewList}>
            {filtered.map((item) => {
              const index = review.findIndex((row) => row.attemptQuestionId === item.attemptQuestionId);
              const tone = reviewTone(item);
              const correctOption = item.question.options.find((option) => option.id === item.correctOptionId);
              const StatusIcon = tone === "correct" ? CheckCircle2 : tone === "incorrect" ? XCircle : MinusCircle;
              const number = item.question.sourceNumber ?? index + 1;
              return (
                <li key={item.attemptQuestionId}>
                  <details
                    className={styles.reviewItem}
                    open={open.has(item.attemptQuestionId)}
                    onToggle={(event) => {
                      const isOpen = event.currentTarget.open;
                      setOpen((prev) => {
                        if (prev.has(item.attemptQuestionId) === isOpen) return prev;
                        const next = new Set(prev);
                        if (isOpen) next.add(item.attemptQuestionId);
                        else next.delete(item.attemptQuestionId);
                        return next;
                      });
                    }}
                  >
                    <summary className={styles.reviewSummary}>
                      <span className={styles.reviewNumber}>{t("reviewNumber", { number })}</span>
                      <span className={styles.reviewPreview}>{plainPreview(item.question.questionText, 140)}</span>
                      <span className={styles.reviewStatus} data-tone={tone}>
                        <StatusIcon size={15} aria-hidden="true" />
                        {tone === "correct"
                          ? t("statusCorrect")
                          : tone === "incorrect"
                            ? t("statusIncorrect")
                            : t("statusUnanswered")}
                        <ChevronDown size={16} aria-hidden="true" className={styles.reviewChevron} />
                      </span>
                    </summary>
                    <div
                      className={cn(styles.reviewBody, watermarkName && studentExamWatermarkHost)}
                    >
                      {watermarkName ? <StudentExamWatermark name={watermarkName} /> : null}
                      <div className={styles.reviewReading}>
                        <RichContent source={item.question.questionText} className={styles.questionText} resolveAssetUrl={resolveAssetUrl} />
                        <dl className={styles.answerList}>
                          {tone === "correct" && item.selection ? (
                            <div className={styles.answerRow} data-tone="correct">
                              <dt>{t("yourAnswerCorrect")}</dt>
                              <dd>
                                <CheckCircle2 size={15} aria-hidden="true" />
                                <span>
                                  {item.selection.label}. <RichInline source={item.selection.text} />
                                </span>
                              </dd>
                            </div>
                          ) : (
                            <>
                              <div className={styles.answerRow} data-tone={tone}>
                                <dt>{t("yourAnswer")}</dt>
                                <dd>
                                  {item.selection ? (
                                    <>
                                      <XCircle size={15} aria-hidden="true" />
                                      <span>
                                        {item.selection.label}. <RichInline source={item.selection.text} />
                                      </span>
                                    </>
                                  ) : (
                                    <span>{t("noAnswer")}</span>
                                  )}
                                </dd>
                              </div>
                              <div className={styles.answerRow} data-tone="correct">
                                <dt>{t("correctAnswer")}</dt>
                                <dd>
                                  <CheckCircle2 size={15} aria-hidden="true" />
                                  {correctOption ? (
                                    <span>
                                      {correctOption.label}. <RichInline source={correctOption.text} />
                                    </span>
                                  ) : (
                                    <span>{item.correctLabel ?? t("correctUnavailable")}</span>
                                  )}
                                </dd>
                              </div>
                            </>
                          )}
                        </dl>
                        <div>
                          <p className={styles.feedbackLabel}>{t("explanation")}</p>
                          {item.explanation && item.explanation.trim().length > 0 ? (
                            <RichContent source={item.explanation} className={styles.explanation} resolveAssetUrl={resolveAssetUrl} />
                          ) : (
                            <p className={styles.hint}>{t("explanationMissing")}</p>
                          )}
                        </div>
                        {item.contentChanged ? <p className={styles.notice}>{t("contentChangedReview")}</p> : null}
                      </div>
                    </div>
                  </details>
                </li>
              );
            })}
          </ol>
        )}
      </section>
    </div>
  );
}
