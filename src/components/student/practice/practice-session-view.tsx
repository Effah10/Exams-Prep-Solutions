"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";

import {
  saveObjectiveAnswerAction,
  submitObjectivePracticeAction,
} from "@/lib/student/practice/actions";
import {
  fixtureAnswerKeys,
  submitFixturePractice,
} from "@/lib/student/practice/fixtures";
import { studentPracticeResultsHref } from "@/lib/student/practice/links";
import { tallyPracticeAnswers, type PracticeSessionPayload } from "@/lib/student/practice/types";
import { studentRoutes } from "@/lib/constants/routes";
import styles from "@/components/student/practice/practice.module.css";

type Props = {
  subjectName: string;
  subjectHref: string;
  initialSession: PracticeSessionPayload;
  fixtureMode?: boolean;
};

type SaveState = "idle" | "saving" | "saved" | "retry" | "conflict";

export function PracticeSessionView({
  subjectName,
  subjectHref,
  initialSession,
  fixtureMode = false,
}: Props) {
  const t = useTranslations("student.practice");
  const router = useRouter();
  const [session, setSession] = useState(initialSession);
  const [index, setIndex] = useState(0);
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [error, setError] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const latestRevision = useRef<Record<string, number>>({});
  const pendingSaves = useRef(0);

  const current = session.questions[index];
  const tally = useMemo(() => tallyPracticeAnswers(session.questions), [session.questions]);

  useEffect(() => {
    if (session.status === "submitted" || session.status === "auto_submitted") {
      router.replace(studentPracticeResultsHref(session.attemptId));
    }
  }, [session.status, session.attemptId, router]);

  if (!current) {
    return (
      <div className={styles.page}>
        <p className={styles.error}>{t("errors.session_failed")}</p>
      </div>
    );
  }

  const persistFixture = (next: PracticeSessionPayload) => {
    sessionStorage.setItem(`eps-fixture-practice:${next.attemptId}`, JSON.stringify(next));
  };

  const saveAnswer = (attemptQuestionId: string, optionId: string) => {
    const option = current.question.options.find((item) => item.id === optionId);
    if (!option) {
      return;
    }

    const item = session.questions.find((q) => q.attemptQuestionId === attemptQuestionId);
    const selectionRevision =
      Math.max(latestRevision.current[attemptQuestionId] ?? 0, item?.selectionRevision ?? 0) + 1;
    latestRevision.current[attemptQuestionId] = selectionRevision;

    setSession((prev) => {
      const next = {
        ...prev,
        questions: prev.questions.map((row) =>
          row.attemptQuestionId === attemptQuestionId
            ? {
                ...row,
                selection: { optionId: option.id, label: option.label, text: option.text },
                selectionRevision,
              }
            : row,
        ),
      };
      if (fixtureMode) {
        persistFixture(next);
      }
      return next;
    });

    if (fixtureMode) {
      setSaveState("saved");
      return;
    }

    setSaveState("saving");
    pendingSaves.current += 1;
    startTransition(async () => {
      const result = await saveObjectiveAnswerAction({
        attemptId: session.attemptId,
        attemptQuestionId,
        selectedOptionId: optionId,
        selectionRevision,
      });
      pendingSaves.current = Math.max(0, pendingSaves.current - 1);
      if (result.status !== "ok") {
        setSaveState("retry");
        setError(result.code);
        return;
      }
      if (latestRevision.current[attemptQuestionId] !== selectionRevision) {
        // Newer local edit in flight — do not treat this response as final Saved.
        return;
      }
      latestRevision.current[attemptQuestionId] = result.selectionRevision;
      setSession((prev) => ({
        ...prev,
        questions: prev.questions.map((row) =>
          row.attemptQuestionId === attemptQuestionId
            ? {
                ...row,
                selection: result.selection,
                selectionRevision: result.selectionRevision,
              }
            : row,
        ),
      }));
      if (result.ignoredStale) {
        setSaveState("conflict");
        setError("conflict_stale");
        return;
      }
      setSaveState("saved");
      setError(null);
    });
  };

  const waitForSaves = async () => {
    const started = Date.now();
    while (pendingSaves.current > 0 && Date.now() - started < 8000) {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  };

  const onSubmit = () => {
    setConfirmOpen(true);
  };

  const confirmSubmit = () => {
    setError(null);
    startTransition(async () => {
      await waitForSaves();
      if (fixtureMode) {
        const keys = fixtureAnswerKeys(session);
        const result = submitFixturePractice(session, keys);
        persistFixture(result);
        router.push(`/dev/student-practice/results?attemptId=${result.attemptId}`);
        return;
      }
      const result = await submitObjectivePracticeAction({ attemptId: session.attemptId });
      if (result.status !== "ok" || !result.href) {
        setError(result.status === "error" ? result.code : "submit_failed");
        setConfirmOpen(false);
        return;
      }
      router.push(result.href);
    });
  };

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div>
          <h1 className={styles.title}>{subjectName}</h1>
          <p className={styles.meta}>
            <span className={styles.badge}>{t("untimed")}</span>
            {" · "}
            {t("progress", { current: index + 1, total: session.questions.length })}
          </p>
        </div>
        <Link href={subjectHref} className={styles.secondary}>
          {t("leaveAndResume")}
        </Link>
      </header>

      <section className={styles.panel} aria-labelledby="practice-question-heading">
        <p className={styles.progress} id="practice-question-heading">
          {t("progress", { current: index + 1, total: session.questions.length })}
        </p>
        <p className={styles.questionText}>{current.question.questionText}</p>

        <div className={styles.options} role="radiogroup" aria-label={t("optionsLabel")}>
          {current.question.options.map((option) => {
            const selected = current.selection?.optionId === option.id;
            return (
              <button
                key={option.id}
                type="button"
                className={styles.option}
                data-selected={selected ? "true" : "false"}
                aria-checked={selected}
                role="radio"
                onClick={() => saveAnswer(current.attemptQuestionId, option.id)}
              >
                <span className={styles.optionLabel} aria-hidden="true">
                  {option.label}
                </span>
                <span>
                  <span className={styles.srOnly}>{option.label}. </span>
                  <span className={styles.optionText}>{option.text}</span>
                </span>
              </button>
            );
          })}
        </div>

        <p className={styles.saveState} role="status" aria-live="polite">
          {saveState === "saving"
            ? t("saveSaving")
            : saveState === "saved"
              ? t("saveSaved")
              : saveState === "conflict"
                ? t("saveConflict")
                : saveState === "retry"
                  ? t("saveRetry")
                  : "\u00a0"}
        </p>
      </section>

      <section className={styles.panel} aria-label={t("navigatorLabel")}>
        <div className={styles.navGrid}>
          {session.questions.map((item, itemIndex) => {
            const answered = Boolean(item.selection?.optionId);
            const state =
              itemIndex === index ? "current" : answered ? "answered" : "unanswered";
            const label =
              state === "current"
                ? t("navCurrent", { number: itemIndex + 1 })
                : answered
                  ? t("navAnswered", { number: itemIndex + 1 })
                  : t("navUnanswered", { number: itemIndex + 1 });
            return (
              <button
                key={item.attemptQuestionId}
                type="button"
                className={styles.navBtn}
                data-state={state}
                aria-label={label}
                aria-current={itemIndex === index ? "true" : undefined}
                onClick={() => setIndex(itemIndex)}
              >
                {itemIndex + 1}
              </button>
            );
          })}
        </div>

        <div className={styles.footerBar}>
          <button
            type="button"
            className={styles.secondary}
            disabled={index === 0}
            onClick={() => setIndex((value) => Math.max(0, value - 1))}
          >
            {t("previous")}
          </button>
          <button
            type="button"
            className={styles.secondary}
            disabled={index >= session.questions.length - 1}
            onClick={() => setIndex((value) => Math.min(session.questions.length - 1, value + 1))}
          >
            {t("next")}
          </button>
          <button type="button" className={styles.danger} disabled={pending} onClick={onSubmit}>
            {t("submit")}
          </button>
        </div>
        {error ? <p className={styles.error}>{t(`errors.${error}` as "errors.submit_failed")}</p> : null}
      </section>

      {confirmOpen ? (
        <section className={styles.panel} role="dialog" aria-labelledby="submit-confirm-title">
          <h2 id="submit-confirm-title" className={styles.title}>
            {t("confirmTitle")}
          </h2>
          <p className={styles.hint}>
            {t("confirmBody", { answered: tally.answered, unanswered: tally.unanswered })}
          </p>
          <div className={styles.actions}>
            <button type="button" className={styles.secondary} onClick={() => setConfirmOpen(false)}>
              {t("confirmCancel")}
            </button>
            <button type="button" className={styles.primary} disabled={pending} onClick={confirmSubmit}>
              {pending ? t("submitting") : t("confirmSubmit")}
            </button>
          </div>
        </section>
      ) : null}

      <p className={styles.hint}>
        <Link href={studentRoutes.dashboard}>{t("backToDashboard")}</Link>
      </p>
    </div>
  );
}
