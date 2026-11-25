"use client";

import { Check, CheckCircle2, Circle, Info, Lock, X, XCircle } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";

import { submitObjectivePracticeAction } from "@/lib/student/practice/actions";
import { checkFixtureAnswerAction, submitFixturePracticeAction } from "@/lib/student/practice/fixture-actions";
import { studentPracticeResultsHref } from "@/lib/student/practice/links";
import { requestObjectiveCheck, requestObjectiveSave } from "@/lib/student/practice/objective-answer-client";
import { markResultsCelebration } from "@/lib/student/results-celebration";
import {
  resumeIndex,
  tallyCheckedAnswers,
  type PracticeFeedback,
  type PracticeQuestionItem,
  type PracticeSelectionSnapshot,
  type PracticeSessionPayload,
} from "@/lib/student/practice/types";
import { studentRoutes } from "@/lib/constants/routes";
import { RichContent } from "@/components/content/rich-content";
import {
  ObjectiveQuestionCard,
  ObjectiveSessionPager,
  objectiveOriginalNumber,
  useAnswerChecks,
  useQuestionPaging,
} from "@/components/student/objective/objective-session";
import { StudentBreadcrumb } from "@/components/student/student-breadcrumb";
import { buildResolveAssetUrl } from "@/lib/content/eps-assets";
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
  /** Server-side profile full name for content watermarks. */
  watermarkName?: string;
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
  watermarkName,
}: Props) {
  const t = useTranslations("student.practice");
  const tNav = useTranslations("student.nav");
  const tSession = useTranslations("student.objectiveSession");
  const router = useRouter();
  const [session, setSession] = useState(initialSession);
  const resolveAssetUrl = useMemo(
    () => (initialSession.assetUrls ? buildResolveAssetUrl(initialSession.assetUrls) : undefined),
    [initialSession.assetUrls],
  );
  const total = session.questions.length;
  const paging = useQuestionPaging(total, resumeIndex(initialSession.questions));
  const [picks, setPicks] = useState<Record<string, string>>({});
  const [finishError, setFinishError] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  /** Answer checking is unavailable, so answers are saved and marked when the practice is finished. */
  const [savedOnly, setSavedOnly] = useState(false);
  const [finishing, startFinish] = useTransition();
  const checks = useAnswerChecks();
  const activeIndex = useRef(paging.index);
  const confirmRef = useRef<HTMLDivElement>(null);
  const failedOnce = useRef(false);
  const focusFeedbackFor = useRef<string | null>(null);

  const resumed = useMemo(() => initialSession.questions.some((item) => item.feedback), [initialSession]);
  const tally = useMemo(() => tallyCheckedAnswers(session.questions), [session.questions]);
  const current = session.questions[paging.index];
  const multiple = total > 1;

  useEffect(() => {
    activeIndex.current = paging.index;
  }, [paging.index]);

  useEffect(() => {
    if (session.status === "submitted" || session.status === "auto_submitted") {
      router.replace(fixtureMode ? `/dev/student-practice/results?attemptId=${session.attemptId}` : studentPracticeResultsHref(session.attemptId));
    }
  }, [session.status, session.attemptId, router, fixtureMode]);

  useEffect(() => {
    const target = focusFeedbackFor.current;
    const node = target ? document.getElementById(`feedback-${target}`) : null;
    if (node) {
      focusFeedbackFor.current = null;
      node.focus({ preventScroll: true });
      node.scrollIntoView({ block: "nearest" });
    }
  }, [session.questions]);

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

  const answeredCount = session.questions.filter((row) => row.feedback || row.selection).length;
  const doneCount = savedOnly ? answeredCount : tally.checked;

  const persistFixture = (next: PracticeSessionPayload) => {
    sessionStorage.setItem(`eps-fixture-practice:${next.attemptId}`, JSON.stringify(next));
  };

  const applyRow = (attemptQuestionId: string, patch: Partial<PracticeQuestionItem>) => {
    setSession((prev) => {
      const next = { ...prev, questions: prev.questions.map((row) => (row.attemptQuestionId === attemptQuestionId ? { ...row, ...patch } : row)) };
      if (fixtureMode) persistFixture(next);
      return next;
    });
  };

  const pickedFor = (row: PracticeQuestionItem) => (row.feedback ? (row.selection?.optionId ?? null) : (picks[row.attemptQuestionId] ?? row.selection?.optionId ?? null));

  const check = (row: PracticeQuestionItem, rowIndex: number) => {
    const attemptQuestionId = row.attemptQuestionId;
    const optionId = pickedFor(row);
    if (!optionId || row.feedback) return;
    const option = row.question.options.find((item) => item.id === optionId);
    checks.run(attemptQuestionId, async () => {
      let outcome: CheckOutcome;
      if (fixtureMode) {
        const search = new URLSearchParams(window.location.search);
        const failFirst = search.has("failCheck") && !failedOnce.current;
        failedOnce.current = failedOnce.current || failFirst;
        const result = search.has("noCheck")
          ? ({ status: "error", code: "check_unavailable" } as const)
          : await checkFixtureAnswerAction({ questionId: row.question.questionId, optionId, failFirst });
        outcome =
          result.status === "ok" && option
            ? { status: "ok", selection: { optionId: option.id, label: option.label, text: option.text }, feedback: result.feedback }
            : { status: "error", code: result.status === "error" ? result.code : "check_failed" };
      } else if (savedOnly) {
        outcome = { status: "error", code: "check_unavailable" };
      } else {
        const result = await requestObjectiveCheck({ kind: "learn", attemptId: session.attemptId, attemptQuestionId, selectedOptionId: optionId });
        outcome = result.status === "ok" ? result : { status: "error", code: result.status === "error" ? result.code : "readonly" };
      }

      if (outcome.status !== "ok" && outcome.code === "check_unavailable") {
        // Answer checking (migration 019) is not installed: store the choice so finishing still marks it.
        const revision = (row.selectionRevision ?? 0) + 1;
        const saved = fixtureMode
          ? option
            ? ({ status: "ok", selection: { optionId: option.id, label: option.label, text: option.text }, selectionRevision: revision } as const)
            : ({ status: "error", code: "invalid_option" } as const)
          : await requestObjectiveSave({ kind: "learn", attemptId: session.attemptId, attemptQuestionId, selectedOptionId: optionId, selectionRevision: revision });
        setSavedOnly(true);
        if (saved.status !== "ok") {
          const code = saved.status === "error" && saved.code === "readonly" ? "readonly" : "save_failed";
          if (code === "readonly") router.refresh();
          return { status: "error", code };
        }
        applyRow(attemptQuestionId, { selection: saved.selection, selectionRevision: saved.selectionRevision });
        if (rowIndex === activeIndex.current && rowIndex < total - 1) paging.setIndex(rowIndex + 1);
        return { status: "ok" };
      }

      if (outcome.status !== "ok") {
        if (outcome.code === "readonly") router.refresh();
        return outcome;
      }
      applyRow(attemptQuestionId, { selection: outcome.selection, feedback: outcome.feedback, checkedAt: new Date().toISOString() });
      if (rowIndex === activeIndex.current) focusFeedbackFor.current = attemptQuestionId;
      return { status: "ok" };
    });
  };

  const finish = () => {
    setFinishError(null);
    startFinish(async () => {
      await checks.flush();
      if (fixtureMode) {
        const result = await submitFixturePracticeAction(session, savedOnly);
        persistFixture(result);
        markResultsCelebration(result.attemptId);
        router.push(`/dev/student-practice/results?attemptId=${result.attemptId}&celebrate=1`);
        return;
      }
      const result = await submitObjectivePracticeAction({ attemptId: session.attemptId });
      if (result.status !== "ok" || !result.href) {
        setFinishError(result.status === "error" ? result.code : "submit_failed");
        setConfirmOpen(false);
        return;
      }
      markResultsCelebration(result.data.attemptId);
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
        <div className={cn(styles.main, styles.sessionMain)}>
          {paging.pair.map((rowIndex) => {
            const row = session.questions[rowIndex];
            const id = row.attemptQuestionId;
            const feedback = row.feedback ?? null;
            const picked = pickedFor(row);
            const savedPick = !feedback && row.selection?.optionId === picked && picked !== null;
            const checkState = checks.states[id];
            const checking = checkState?.status === "checking";
            const errorCode = checkState?.status === "error" ? checkState.code : null;
            const optionState = (optionId: string) => {
              if (!feedback) return picked === optionId ? "selected" : "idle";
              if (optionId === feedback.correctOptionId) return "correct";
              if (optionId === picked) return "incorrect";
              return "muted";
            };
            const position = rowIndex + 1;
            const heading = t("progress", { current: position, total });
            const original = objectiveOriginalNumber(row.question.sourceNumber, position);
            return (
              <ObjectiveQuestionCard
                key={id}
                headingId={paging.headingId(rowIndex)}
                heading={heading}
                originalNumberLabel={original == null ? null : tSession("originalNumber", { number: original })}
                active={rowIndex === paging.index}
                watermarkName={watermarkName}
                headExtra={row.question.topicName ? <span className={styles.topicTag}>{row.question.topicName}</span> : null}
                questionText={row.question.questionText}
                groupLabel={heading}
                options={row.question.options}
                optionState={optionState}
                optionStatus={(optionId) => {
                  const state = optionState(optionId);
                  if (state === "correct")
                    return (
                      <span className={styles.optionStatus}>
                        <CheckCircle2 size={16} aria-hidden="true" />
                        {t("correctAnswer")}
                      </span>
                    );
                  if (state === "incorrect")
                    return (
                      <span className={styles.optionStatus}>
                        <XCircle size={16} aria-hidden="true" />
                        {t("yourAnswer")}
                      </span>
                    );
                  return null;
                }}
                checkedOptionId={picked}
                disabled={Boolean(feedback) || checking}
                onSelect={(option) => {
                  setPicks((prev) => ({ ...prev, [id]: option.id }));
                  checks.clearError(id);
                }}
                onActivate={() => paging.setIndex(rowIndex)}
                resolveAssetUrl={resolveAssetUrl}
              >
                {feedback ? (
                  <div
                    id={`feedback-${id}`}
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
                      <RichContent source={feedback.explanation} className={styles.explanation} resolveAssetUrl={resolveAssetUrl} />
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

                {row.contentChanged ? (
                  <p className={styles.notice} data-tone="info">
                    <Info size={17} aria-hidden="true" />
                    <span>{t("contentChangedNote")}</span>
                  </p>
                ) : null}

                {errorCode ? (
                  <p className={styles.error} role="alert">
                    {t(`errors.${errorCode}` as "errors.check_failed")}
                  </p>
                ) : null}

                <div className={styles.cardFoot}>
                  {feedback && rowIndex === total - 1 ? <p className={styles.hint}>{multiple ? t("lastQuestionHint") : t("onlyQuestionHint")}</p> : null}
                  {!feedback ? (
                    <div className={styles.actions}>
                      <button type="button" className={styles.primary} disabled={!picked || checking} aria-busy={checking} onClick={() => check(row, rowIndex)}>
                        {checking ? (savedOnly ? t("saveSaving") : t("checking")) : savedOnly ? t("saveAnswer") : errorCode === "check_failed" ? t("retryCheck") : t("check")}
                      </button>
                    </div>
                  ) : null}
                </div>
              </ObjectiveQuestionCard>
            );
          })}
          {multiple ? (
            <ObjectiveSessionPager
              canPrevious={paging.canStep(-1)}
              canNext={paging.canStep(1)}
              onPrevious={() => paging.step(-1)}
              onNext={() => paging.step(1)}
              previousLabel={t("previous")}
              nextLabel={t("next")}
            />
          ) : null}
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
                      itemIndex === paging.index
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
                          aria-current={itemIndex === paging.index ? "true" : undefined}
                          onClick={() => paging.open(itemIndex)}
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
                    <button type="button" className={styles.finish} disabled={finishing || checks.checking} aria-busy={finishing} onClick={finish}>
                      {finishing ? t("finishing") : t("finishNow")}
                    </button>
                    <button type="button" className={styles.secondary} disabled={finishing} onClick={() => setConfirmOpen(false)}>
                      {t("confirmCancel")}
                    </button>
                  </div>
                </div>
              ) : (
                <button type="button" className={cn(styles.secondary, styles.block)} disabled={finishing || checks.checking} aria-busy={finishing || checks.checking} onClick={requestFinish}>
                  {checks.checking ? tSession("checking") : t("finish")}
                </button>
              )}
              {finishError ? (
                <p className={styles.error} role="alert">
                  {t(`errors.${finishError}` as "errors.submit_failed")}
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
