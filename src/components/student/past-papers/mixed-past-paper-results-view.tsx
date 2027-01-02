"use client";

import { useTranslations } from "next-intl";
import { markResultViewedAction } from "@/lib/student/results/viewed-actions";
import { useStudentResultsUnread } from "../results/results-unread-provider";
import { useEffect, useMemo } from "react";

import { TheoryAutoStatus } from "@/components/student/past-papers/theory-auto-status";
import { TheoryFeedbackQuestion, TheoryPracticeNotice } from "@/components/student/past-papers/theory-feedback-view";
import { PracticeResultsView } from "@/components/student/practice/practice-results-view";
import { buildResolveAssetUrl } from "@/lib/content/eps-assets";
import type { TheoryAutoStudentState } from "@/lib/student/past-papers/auto-state";
import type { TheoryFeedback } from "@/lib/student/past-papers/theory-feedback";
import type { PastPaperSession, TheoryAnswerNode } from "@/lib/student/past-papers/types";
import { mixedPaperSections, pastPaperQuestionAnswered, skippedSectionB } from "@/lib/student/past-papers/types";
import styles from "@/components/student/practice/practice.module.css";

function reviewNodes(raw: unknown): TheoryAnswerNode[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const node = item as Record<string, unknown>;
    return [{
      key: String(node.key ?? ""),
      parentKey: node.parentKey == null ? null : String(node.parentKey),
      label: node.label == null ? null : String(node.label),
      prompt: String(node.prompt ?? ""),
      marks: typeof node.marks === "number" ? node.marks : null,
      answerable: node.answerable === true,
      depth: Number(node.depth) || 0,
      displayOrder: Number(node.displayOrder) || 0,
    }];
  });
}

type Props = {
  session: PastPaperSession;
  subjectName: string;
  subjectHref: string;
  watermarkName?: string;
  autoMarking?: TheoryAutoStudentState | null;
  feedback?: TheoryFeedback | null;
};

/**
 * Full A+B review after both sections close. Objective % is labelled as Section A only;
 * pending theory marks show as awaiting — never treated as zero / final grade.
 */
export function MixedPastPaperResultsView({
  session,
  subjectName,
  subjectHref,
  watermarkName,
  autoMarking = null,
  feedback = null,
}: Props) {
  const t = useTranslations("student.pastPapers");
  const sections = useMemo(() => mixedPaperSections(session.questions), [session.questions]);
  const skipped = skippedSectionB(session);
  const marked = session.theoryAssessment?.status === "marked" ? session.theoryAssessment : null;
  const { refresh } = useStudentResultsUnread();
  useEffect(() => {
    if (!marked && !skipped) return;
    const timer = window.setTimeout(() => {
      void markResultViewedAction(session.attemptId).then(result => {
        if (result.ok) refresh();
      });
    }, 0);
    return () => window.clearTimeout(timer);
  }, [marked, skipped, refresh, session.attemptId]);
  const theoryStatus = marked
    ? t("sectionBResult", { awarded: marked.awarded, maximum: marked.maximum })
    : t("theoryAwaitingMarking");
  const theoryReview = skipped ? [] : session.theoryReview ?? [];
  const resolveAssetUrl = useMemo(
    () => (session.assetUrls ? buildResolveAssetUrl(session.assetUrls) : undefined),
    [session.assetUrls],
  );
  const objectiveSession = useMemo(() => {
    const objectiveQuestions = session.questions.filter((q) => q.itemType !== "theory");
    return {
      ...session,
      questions: objectiveQuestions,
      review: session.review,
      counts: session.counts,
    };
  }, [session]);

  const total = marked && (marked.rawEarned ?? null) !== null && (marked.rawAttainable ?? null) !== null;

  return (
    <div className={styles.page} data-testid="mixed-past-paper-results">
      {!skipped && !marked && autoMarking ? <TheoryAutoStatus attemptId={session.attemptId} initial={autoMarking} /> : null}
      <section className={styles.panel} aria-labelledby="section-breakdown-heading">
        <h2 id="section-breakdown-heading" className={styles.panelTitle}>
          {t("sectionBreakdownTitle")}
        </h2>
        {total && marked ? (
          <p className={styles.panelTitle} data-testid="mixed-total-result">
            {t("feedback.fullPaperTotal", { awarded: marked.rawEarned ?? 0, maximum: marked.rawAttainable ?? 0, percentage: marked.percentage })}
          </p>
        ) : null}
        {marked && feedback ? <TheoryPracticeNotice feedback={feedback} /> : null}
        <p className={styles.hint}>{t("objectiveScoreOnly")}</p>
        {session.percentage != null ? (
          <p className={styles.panelTitle}>
            {session.objectiveScore} / {session.maximumScore} ({session.percentage}%)
          </p>
        ) : null}
        {theoryReview.length > 0 ? (
          <p className={styles.hint} data-testid={marked ? "theory-marked-result" : "theory-awaiting-marking"}>
            {theoryStatus}
          </p>
        ) : null}
        <ul className={styles.sectionCardList}>
          {sections.filter((section) => !skipped || section.format === "objective").map((section) => {
            const items = section.indices.map((i) => session.questions[i]).filter(Boolean);
            const answered = items.filter((item) => pastPaperQuestionAnswered(item)).length;
            const label = section.id === "objective" ? t("sectionA") : t("sectionB");
            return (
              <li key={section.id} className={styles.sectionCard}>
                <div>
                  <h3 className={styles.sectionCardTitle}>{label}</h3>
                  <p className={styles.meta}>
                    {t("sectionQuestionCount", { count: items.length })}
                    {" · "}
                    {section.format === "theory"
                      ? theoryStatus
                      : `${answered} / ${items.length}`}
                  </p>
                </div>
              </li>
            );
          })}
          {skipped ? <li className={styles.sectionCard}>{t("sectionB")} · {t("sectionSkipped")}</li> : null}
        </ul>
      </section>

      <details data-testid="review-full-paper">
        <summary className={styles.secondary}>{t("reviewFullPaper")}</summary>
        <PracticeResultsView
          subjectName={subjectName}
          subjectHref={subjectHref}
          practiseAgainHref={subjectHref}
          timingLabel={t("reviewFullPaper")}
          repeatLabel={t("backToPapers")}
          session={objectiveSession}
          watermarkName={watermarkName}
        />
      </details>

      {theoryReview.length > 0 ? (
        <section className={styles.panel} aria-labelledby="theory-review-heading">
          <h2 id="theory-review-heading" className={styles.panelTitle}>
            {t("sectionB")}
          </h2>
          <ol className={styles.responseList}>
            {theoryReview.map((item, index) => {
              const question = item.question as { questionText?: string; sourceNumber?: number | null; nodes?: unknown };
              const detail = marked ? feedback?.questions.find((entry) => entry.attemptQuestionId === item.attemptQuestionId) ?? null : null;
              const awards = detail?.parts.map((part) => part.awarded) ?? [];
              return (
                <li key={item.attemptQuestionId} className={styles.responseCard} data-testid="theory-result-card">
                  <TheoryFeedbackQuestion
                    number={question.sourceNumber ?? index + 1}
                    questionText={String(question.questionText ?? "")}
                    nodes={reviewNodes(question.nodes)}
                    responses={item.responses}
                    feedback={detail}
                    awarded={awards.length && awards.every((value) => value !== null) ? awards.reduce<number>((sum, value) => sum + (value ?? 0), 0) : null}
                    maximum={detail?.maximum ?? null}
                    comment={null}
                    resolveAssetUrl={resolveAssetUrl}
                  />
                </li>
              );
            })}
          </ol>
        </section>
      ) : null}
    </div>
  );
}
