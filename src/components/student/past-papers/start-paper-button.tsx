"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";

import styles from "@/components/student/student-subjects.module.css";
import { Dialog } from "@/components/ui/dialog";
import { startPastPaperAction } from "@/lib/student/past-papers/actions";

const FULL_EXAM_FOLLOW_ON_KEY = "eps:full-exam-follow-on";

export function rememberFullExamFollowOn(attemptId: string, theoryPaperId: string) {
  try {
    sessionStorage.setItem(`${FULL_EXAM_FOLLOW_ON_KEY}:${attemptId}`, theoryPaperId);
  } catch {
    /* private mode */
  }
}

export function takeFullExamFollowOn(attemptId: string): string | null {
  try {
    const key = `${FULL_EXAM_FOLLOW_ON_KEY}:${attemptId}`;
    const value = sessionStorage.getItem(key);
    if (value) sessionStorage.removeItem(key);
    return value;
  } catch {
    return null;
  }
}

export function StartPaperButton({
  paperId,
  label,
  duration,
  instructions,
  questionCount = null,
  answerCount = null,
  selectionSections = [],
  paperType = "objective",
  ranking = null,
  followOnTheoryPaperId = null,
  scope = null,
  rankingExcluded = null,
  triggerClassName,
  testId,
}: {
  paperId: string;
  label: string;
  duration: number;
  instructions: string | null;
  questionCount?: number | null;
  answerCount?: number | null;
  selectionSections?: { label: string; title: string | null; mode: "all" | "choose"; pick: number | null }[];
  paperType?: string;
  ranking?: { participate: boolean; nickname: string | null } | null;
  followOnTheoryPaperId?: string | null;
  scope?: "objective" | "theory" | null;
  /** Why this attempt cannot enter official rankings, when it cannot. */
  rankingExcluded?: "component" | "section" | "practice" | null;
  triggerClassName?: string;
  testId?: string;
}) {
  const t = useTranslations("student.pastPapers");
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState(false);
  const [open, setOpen] = useState(false);
  const begin = () => start(async () => {
    setError(false);
    const result = await startPastPaperAction({
      paperId,
      clientRequestId: crypto.randomUUID(),
      followOnTheoryPaperId,
      scope,
    });
    if (result.status === "ok") {
      if (result.followOnTheoryPaperId) {
        rememberFullExamFollowOn(result.data.attemptId, result.followOnTheoryPaperId);
      }
      router.push(result.href);
    } else {
      setOpen(false);
      setError(true);
    }
  });
  const rankingNote = rankingExcluded === "component"
    ? t("rankingExcludedComponent")
    : rankingExcluded === "practice"
    ? t("rankingExcludedPractice")
    : rankingExcluded === "section"
      ? t("rankingExcludedSection")
      : paperType === "theory"
      ? ranking?.participate && ranking.nickname
        ? t("rankingOn", { nickname: ranking.nickname })
        : ranking
          ? t("rankingOff")
          : t("rankingTheory")
      : ranking?.participate && ranking.nickname
        ? t("rankingOn", { nickname: ranking.nickname })
        : ranking
          ? t("rankingOff")
          : null;

  return (
    <div>
      <button
        className={triggerClassName ?? styles.topicPractice}
        type="button"
        disabled={pending}
        onClick={() => setOpen(true)}
        data-testid={testId}
      >
        {label}
      </button>
      {error ? <p className={styles.practiceNote} role="alert">{t("errors.start")}</p> : null}
      <Dialog open={open} onClose={() => setOpen(false)} title={t("startTitle")} description={t("startDescription", { duration })}>
        <div className={styles.practiceBody}>
          {questionCount ? <p className={styles.practiceNote}>{t("previewQuestionCount", { count: questionCount })}</p> : null}
          {answerCount ? <p className={styles.practiceNote}>{t("previewAnswerCount", { count: answerCount })}</p> : null}
          {selectionSections.map((section) => (
            <p key={section.label} className={styles.practiceNote}>
              {section.mode === "choose"
                ? t("previewSectionChoose", { section: section.title ? `${section.label}: ${section.title}` : section.label, pick: section.pick ?? 0 })
                : t("previewSectionAll", { section: section.title ? `${section.label}: ${section.title}` : section.label })}
            </p>
          ))}
          {instructions ? <p className={styles.practiceNote}>{instructions}</p> : null}
          <p className={styles.practiceNote}>{t("timerWarning")}</p>
          {rankingNote ? <p className={styles.practiceNote}>{rankingNote}</p> : null}
          <div className={styles.practiceActions}>
            <button className={styles.practicePrimary} type="button" disabled={pending} onClick={begin}>{pending ? t("starting") : t("begin")}</button>
            <button className={styles.practiceSecondary} type="button" disabled={pending} onClick={() => setOpen(false)}>{t("cancel")}</button>
          </div>
        </div>
      </Dialog>
    </div>
  );
}
