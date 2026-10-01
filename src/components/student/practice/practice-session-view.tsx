"use client";

import { ArrowLeft, ArrowRight, Check, CheckCircle2, Circle, Info, Lock, X, XCircle } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";

import { checkObjectiveAnswerAction, saveObjectiveAnswerAction, submitObjectivePracticeAction } from "@/lib/student/practice/actions";
import { checkFixtureAnswerAction, submitFixturePracticeAction } from "@/lib/student/practice/fixture-actions";
import { studentPracticeResultsHref } from "@/lib/student/practice/links";
import {
  resumeIndex,
  tallyCheckedAnswers,
  type PracticeFeedback,
  type PracticeSelectionSnapshot,
  type PracticeSessionPayload,
} from "@/lib/student/practice/types";
import { studentRoutes } from "@/lib/constants/routes";
import { RichContent, RichInline } from "@/components/content/rich-content";
import { StudentBreadcrumb } from "@/components/student/student-breadcrumb";
import { cn } from "@/utils/cn";
import styles from "@/components/student/practice/practice.module.css";

type Props = {
  subjectName: string;
  /** Where "Leave and resume later" goes: the subject's practice setup. */
  subjectHref: string;
  /** The subject page, for the breadcrumb. */
  subjectPageHref: string;
  subjectsHref?: string;
  initialSession: PracticeSessionPayload;
  fixtureMode?: boolean;
};

type CheckOutcome =
  | { status: "ok"; selection: PracticeSelectionSnapshot; feedback: PracticeFeedback }
  | { status: "error"; code: string };

export function PracticeSessionView({
  subjectName,
  subjectHref,
  subjectPageHref,
  subjectsHref = studentRoutes.subjects,
  initialSession,
  fixtureMode = false,
}: Props) {
  const t = useTranslations("student.practice");
  const tNav = useTranslations("student.nav");
  const router = useRouter();
  const [session, setSession] = useState(initialSession);
  const [index, setIndex] = useState(() => resumeIndex(initialSession.questions));
  const [picks, setPicks] = useState<Record<string, string>>({});
  const [error, setError] = useState<{ code: string; attemptQuestionId: string | null } | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  /** Answer checking is unavailable, so answers are saved and marked when the practice is finished. */
  const [savedOnly, setSavedOnly] = useState(false);
  const [checking, startCheck] = useTransition();
  const [finishing, startFinish] = useTransition();
  const inFlight = useRef<string | null>(null);
  const feedbackRef = useRef<HTMLDivElement>(null);
  const questionRef = useRef<HTMLElement>(null);
  const confirmRef = useRef<HTMLDivElement>(null);
  const failedOnce = useRef(false);
  const focusFeedbackFor = useRef<string | null>(null);

  const resumed = useMemo(() => initialSession.questions.some((item) => item.feedback), [initialSession]);
  const tally = useMemo(() => tallyCheckedAnswers(session.questions), [session.questions]);
  const current = session.questions[index];
  const total = session.questions.length;
  const multiple = total > 1;

  useEffect(() => {
    if (session.status === "submitted" || session.status === "auto_submitted") {
      router.replace(fixtureMode ? `/dev/student-practice/results?attemptId=${session.attemptId}` : studentPracticeResultsHref(session.attemptId));
    }
  }, [session.status, session.attemptId, router, fixtureMode]);

  useEffect(() => {
    const target = focusFeedbackFor.current;
    const node = feedbackRef.current;
    if (target && session.questions[index]?.attemptQuestionId === target && node) {
      focusFeedbackFor.current = null;
      node.focus({ preventScroll: true });
      node.scrollIntoView({ block: "nearest" });
    }
  }, [session.questions, index]);

  useEffect(() => {
    if (confirmOpen) confirmRef.current?.focus();
  }, [confirmOpen]);

  if (!current) {
    return (
      <div className={styles.page}>
        <p className={styles.error} role="alert">
          {t("errors.session_failed")}
        </p>
      </div>
    );
  }

  const feedback = current.feedback ?? null;
  const picked = feedback ? (current.selection?.optionId ?? null) : (picks[current.attemptQuestionId] ?? current.selection?.optionId ?? null);
  const savedPick = !feedback && current.selection?.optionId === picked && picked !== null;
  const answeredCount = session.questions.filter((row) => row.feedback || row.selection).length;
  const doneCount = savedOnly ? answeredCount : tally.checked;
  const isLast = index >= total - 1;
  const currentError = error && (error.attemptQuestionId === null || error.attemptQuestionId === current.attemptQuestionId) ? error.code : null;

  const persistFixture = (next: PracticeSessionPayload) => {
    sessionStorage.setItem(`eps-fixture-practice:${next.attemptId}`, JSON.stringify(next));
  };

  const goTo = (next: number) => {
    setIndex(Math.max(0, Math.min(total - 1, next)));
    setError(null);
    requestAnimationFrame(() => {
      const panel = questionRef.current;
      if (panel && panel.getBoundingClientRect().top < 0) panel.scrollIntoView({ block: "start" });
    });
  };

  const check = () => {
    const attemptQuestionId = current.attemptQuestionId;
    const optionId = picked;
    if (!optionId || feedback || inFlight.current) return;
    inFlight.current = attemptQuestionId;
    setError(null);
    startCheck(async () => {
      let outcome: CheckOutcome;
      if (fixtureMode) {
        const search = new URLSearchParams(window.location.search);
        const failFirst = search.has("failCheck") && !failedOnce.current;
        failedOnce.current = failedOnce.current || failFirst;
        const result = search.has("noCheck")
          ? ({ status: "error", code: "check_unavailable" } as const)
          : await checkFixtureAnswerAction({ questionId: current.question.questionId, optionId, failFirst });
        const option = current.question.options.find((item) => item.id === optionId);
        outcome =
          result.status === "ok" && option
            ? { status: "ok", selection: { optionId: option.id, label: option.label, text: option.text }, feedback: result.feedback }
            : { status: "error", code: result.status === "error" ? result.code : "check_failed" };
      } else {
        outcome = savedOnly
          ? { status: "error", code: "check_unavailable" }
          : await checkObjectiveAnswerAction({ attemptId: session.attemptId, attemptQuestionId, selectedOptionId: optionId });
      }

      if (outcome.status !== "ok" && outcome.code === "check_unavailable") {
        // Answer checking (migration 019) is not installed: store the choice so finishing still marks it.
        const revision = (current.selectionRevision ?? 0) + 1;
        const option = current.question.options.find((item) => item.id === optionId);
        const saved = fixtureMode
          ? option
            ? ({ status: "ok", selection: { optionId: option.id, label: option.label, text: option.text }, selectionRevision: revision } as const)
            : ({ status: "error", code: "invalid_option" } as const)
          : await saveObjectiveAnswerAction({ attemptId: session.attemptId, attemptQuestionId, selectedOptionId: optionId, selectionRevision: revision });
        inFlight.current = null;
        setSavedOnly(true);
        if (saved.status !== "ok") {
          setError({ code: saved.code === "readonly" ? "readonly" : "save_failed", attemptQuestionId });
          if (saved.code === "readonly") router.refresh();
          return;
        }
        setSession((prev) => {
          const next = {
            ...prev,
            questions: prev.questions.map((row) =>
              row.attemptQuestionId === attemptQuestionId ? { ...row, selection: saved.selection, selectionRevision: saved.selectionRevision } : row,
            ),
          };
          if (fixtureMode) persistFixture(next);
          return next;
        });
        if (!isLast) goTo(index + 1);
        return;
      }
      inFlight.current = null;

      if (outcome.status !== "ok") {
        setError({ code: outcome.code, attemptQuestionId });
        if (outcome.code === "readonly") router.refresh();
        return;
      }
      const { selection, feedback: result } = outcome;
      setSession((prev) => {
        const next = {
          ...prev,
          questions: prev.questions.map((row) =>
            row.attemptQuestionId === attemptQuestionId ? { ...row, selection, feedback: result, checkedAt: new Date().toISOString() } : row,
          ),
        };
        if (fixtureMode) persistFixture(next);
        return next;
      });
      focusFeedbackFor.current = attemptQuestionId;
    });
  };

  const finish = () => {
    setError(null);
    startFinish(async () => {
      if (fixtureMode) {
        const result = await submitFixturePracticeAction(session, savedOnly);
        persistFixture(result);
        router.push(`/dev/student-practice/results?attemptId=${result.attemptId}`);
        return;
      }
      const result = await submitObjectivePracticeAction({ attemptId: session.attemptId });
      if (result.status !== "ok" || !result.href) {
        setError({ code: result.status === "error" ? result.code : "submit_failed", attemptQuestionId: null });
        setConfirmOpen(false);
        return;
      }
      router.push(result.href);
    });
  };

  const requestFinish = () => {
    const remaining = savedOnly ? total - answeredCount : tally.unchecked;
    if (remaining > 0) {
      setConfirmOpen(true);
      return;
    }
    finish();
  };

  const optionState = (optionId: string) => {
    if (!feedback) return picked === optionId ? "selected" : "idle";
    if (optionId === feedback.correctOptionId) return "correct";
    if (optionId === picked) return "incorrect";
    return "muted";
  };

  const primaryAction = !feedback ? (
    <button type="button" className={styles.primary} disabled={!picked || checking} aria-busy={checking} onClick={check}>
      {checking ? (savedOnly ? t("saveSaving") : t("checking")) : savedOnly ? t("saveAnswer") : currentError === "check_failed" ? t("retryCheck") : t("check")}
    </button>
  ) : !isLast ? (
    <button type="button" className={styles.primary} onClick={() => goTo(index + 1)}>
      {t("nextQuestion")}
      <ArrowRight size={16} aria-hidden="true" />
    </button>
  ) : null;

  return (
    <div className={styles.page}>
      <StudentBreadcrumb
        items={[
          { label: tNav("subjects"), href: subjectsHref },
          { label: subjectName, href: subjectPageHref },
          { label: t("crumbSession") },
        ]}
      />
      <header className={styles.pageHead}>
        <h1 className={styles.title}>{subjectName}</h1>
        <p className={styles.meta}>
          <span className={styles.badge}>{t("untimed")}</span>
          {current.question.topicName ? <span>{current.question.topicName}</span> : null}
        </p>
      </header>

      {savedOnly ? (
        <p className={styles.notice} data-tone="info" role="status">
          <Info size={17} aria-hidden="true" />
          <span>{t("feedbackUnavailableNote")}</span>
        </p>
      ) : resumed ? (
        <p className={styles.notice} data-tone="info" role="status">
          <Info size={17} aria-hidden="true" />
          <span>{t("resumedNote")}</span>
        </p>
      ) : null}

      <div className={styles.layout}>
        <div className={styles.main}>
          <section ref={questionRef} className={cn(styles.panel, styles.questionPanel)} aria-labelledby="practice-question-heading">
            <div className={styles.questionHead}>
              <h2 className={styles.questionNumber} id="practice-question-heading">
                {t("progress", { current: index + 1, total })}
              </h2>
              {current.question.topicName ? <span className={styles.topicTag}>{current.question.topicName}</span> : null}
            </div>

            <div className={styles.reading}>
              <RichContent source={current.question.questionText} className={styles.questionText} />

              <div className={styles.options} role="radiogroup" aria-labelledby="practice-question-heading" aria-disabled={feedback ? true : undefined}>
                {current.question.options.map((option) => {
                  const state = optionState(option.id);
                  return (
                    <button
                      key={option.id}
                      type="button"
                      className={styles.option}
                      data-state={state}
                      aria-checked={picked === option.id}
                      role="radio"
                      disabled={Boolean(feedback) || checking}
                      onClick={() => {
                        setPicks((prev) => ({ ...prev, [current.attemptQuestionId]: option.id }));
                        setError(null);
                      }}
                    >
                      <span className={styles.optionLabel} aria-hidden="true">
                        {option.label}
                      </span>
                      <span>
                        <span className={styles.srOnly}>{option.label}. </span>
                        <RichInline source={option.text} className={styles.optionText} />
                      </span>
                      {state === "correct" ? (
                        <span className={styles.optionStatus}>
                          <CheckCircle2 size={16} aria-hidden="true" />
                          {t("correctAnswer")}
                        </span>
                      ) : state === "incorrect" ? (
                        <span className={styles.optionStatus}>
                          <XCircle size={16} aria-hidden="true" />
                          {t("yourAnswer")}
                        </span>
                      ) : (
                        <span aria-hidden="true" />
                      )}
                    </button>
                  );
                })}
              </div>

              {feedback ? (
                <div
                  ref={feedbackRef}
                  tabIndex={-1}
                  className={styles.feedback}
                  data-tone={feedback.isCorrect ? "correct" : "incorrect"}
                  data-testid="practice-feedback"
                  role="status"
                  aria-live="polite"
                >
                  <p className={styles.feedbackTitle}>
                    {feedback.isCorrect ? <CheckCircle2 size={19} aria-hidden="true" /> : <XCircle size={19} aria-hidden="true" />}
                    {feedback.isCorrect ? t("feedbackCorrect") : t("feedbackIncorrect", { label: feedback.correctLabel ?? "?" })}
                  </p>
                  <p className={styles.feedbackLabel}>{t("explanation")}</p>
                  {feedback.explanation && feedback.explanation.trim() ? (
                    <RichContent source={feedback.explanation} className={styles.explanation} />
                  ) : (
                    <p className={styles.hint}>{t("explanationMissing")}</p>
                  )}
                  <p className={styles.lockedNote}>
                    <Lock size={13} aria-hidden="true" />
                    {t("lockedNote")}
                  </p>
                </div>
              ) : savedPick && savedOnly ? (
                <p className={styles.hint} role="status">
                  {t("savedForFinish")}
                </p>
              ) : !picked ? (
                <p className={styles.hint}>{savedOnly ? t("chooseToSave") : t("chooseFirst")}</p>
              ) : null}

              {current.contentChanged ? (
                <p className={styles.notice} data-tone="info">
                  <Info size={17} aria-hidden="true" />
                  <span>{t("contentChangedNote")}</span>
                </p>
              ) : null}

              {currentError && error?.attemptQuestionId !== null ? (
                <p className={styles.error} role="alert">
                  {t(`errors.${currentError}` as "errors.check_failed")}
                </p>
              ) : null}
            </div>

            <div className={styles.questionFoot}>
              {multiple ? (
                <button type="button" className={styles.secondary} disabled={index === 0} onClick={() => goTo(index - 1)}>
                  <ArrowLeft size={16} aria-hidden="true" />
                  {t("previous")}
                </button>
              ) : null}
              {feedback && isLast ? <p className={styles.hint}>{multiple ? t("lastQuestionHint") : t("onlyQuestionHint")}</p> : null}
              <div className={styles.actions}>
                {!feedback && multiple && !isLast ? (
                  <button type="button" className={styles.secondary} onClick={() => goTo(index + 1)}>
                    {t("next")}
                    <ArrowRight size={16} aria-hidden="true" />
                  </button>
                ) : null}
                {primaryAction}
              </div>
            </div>
          </section>
        </div>

        <aside className={styles.rail} aria-label={t("sessionPanelLabel")}>
          <section className={styles.panel}>
            <div className={cn(styles.railSection, styles.progressBlock)}>
              <p className={styles.progressLine} data-testid="practice-tally">
                {savedOnly ? t("progressAnswered", { answered: answeredCount, total }) : t("progressChecked", { checked: tally.checked, total, correct: tally.correct })}
              </p>
              <div
                className={styles.progressBar}
                role="progressbar"
                aria-label={t("progressLabel")}
                aria-valuemin={0}
                aria-valuemax={total}
                aria-valuenow={doneCount}
              >
                <div className={styles.progressFill} style={{ width: `${Math.round((doneCount / Math.max(1, total)) * 100)}%` }} />
              </div>
            </div>

            {multiple ? (
              <nav className={styles.railSection} aria-label={t("navigatorLabel")}>
                <ol className={styles.navGrid}>
                  {session.questions.map((item, itemIndex) => {
                    const state = item.feedback ? (item.feedback.isCorrect ? "correct" : "incorrect") : item.selection ? "saved" : "unanswered";
                    const label =
                      itemIndex === index
                        ? t("navCurrent", { number: itemIndex + 1 })
                        : state === "correct"
                          ? t("navCorrect", { number: itemIndex + 1 })
                          : state === "incorrect"
                            ? t("navIncorrect", { number: itemIndex + 1 })
                            : state === "saved"
                              ? t("navAnswered", { number: itemIndex + 1 })
                              : t("navUnchecked", { number: itemIndex + 1 });
                    return (
                      <li key={item.attemptQuestionId}>
                        <button
                          type="button"
                          className={styles.navBtn}
                          data-state={state}
                          aria-label={label}
                          aria-current={itemIndex === index ? "true" : undefined}
                          onClick={() => goTo(itemIndex)}
                        >
                          {itemIndex + 1}
                          {state === "correct" ? <Check size={13} aria-hidden="true" /> : state === "incorrect" ? <X size={13} aria-hidden="true" /> : state === "saved" ? <Circle size={8} fill="currentColor" aria-hidden="true" /> : null}
                        </button>
                      </li>
                    );
                  })}
                </ol>
                {tally.checked > 0 || answeredCount > 0 ? (
                  <ul className={styles.legend}>
                    {savedOnly ? (
                      <li>
                        <Circle size={8} fill="currentColor" aria-hidden="true" />
                        {t("legendSaved")}
                      </li>
                    ) : (
                      <>
                        <li>
                          <Check size={13} aria-hidden="true" />
                          {t("statusCorrect")}
                        </li>
                        <li>
                          <X size={13} aria-hidden="true" />
                          {t("statusIncorrect")}
                        </li>
                      </>
                    )}
                  </ul>
                ) : null}
              </nav>
            ) : null}

            <div className={styles.railSection}>
              {confirmOpen ? (
                <div ref={confirmRef} tabIndex={-1} className={styles.confirm} role="group" aria-labelledby="finish-confirm-title" data-testid="finish-confirm">
                  <h2 id="finish-confirm-title" className={styles.confirmTitle}>
                    {t("finishConfirmTitle")}
                  </h2>
                  <p className={styles.hint}>
                    {savedOnly
                      ? t("confirmBody", { answered: answeredCount, unanswered: total - answeredCount })
                      : t("finishConfirmBody", { checked: tally.checked, unchecked: tally.unchecked })}
                  </p>
                  <div className={styles.actions}>
                    <button type="button" className={styles.finish} disabled={finishing} aria-busy={finishing} onClick={finish}>
                      {finishing ? t("finishing") : t("finishNow")}
                    </button>
                    <button type="button" className={styles.secondary} disabled={finishing} onClick={() => setConfirmOpen(false)}>
                      {t("confirmCancel")}
                    </button>
                  </div>
                </div>
              ) : (
                <button type="button" className={cn(styles.secondary, styles.block)} disabled={finishing} aria-busy={finishing} onClick={requestFinish}>
                  {t("finish")}
                </button>
              )}
              {error && error.attemptQuestionId === null ? (
                <p className={styles.error} role="alert">
                  {t(`errors.${error.code}` as "errors.submit_failed")}
                </p>
              ) : null}
              <Link href={subjectHref} className={cn(styles.secondary, styles.block)}>
                {t("leaveAndResume")}
              </Link>
            </div>
          </section>
        </aside>
      </div>
    </div>
  );
}
