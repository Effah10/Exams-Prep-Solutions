"use client";

import { MinusCircle } from "lucide-react";
import { useTranslations } from "next-intl";
import { useMemo } from "react";

import { RichContent } from "@/components/content/rich-content";
import { PracticeResultsView } from "@/components/student/practice/practice-results-view";
import { buildResolveAssetUrl } from "@/lib/content/eps-assets";
import type { PastPaperSession } from "@/lib/student/past-papers/types";
import { mixedPaperSections, pastPaperQuestionAnswered, skippedSectionB } from "@/lib/student/past-papers/types";
import styles from "@/components/student/practice/practice.module.css";

type Props = {
  session: PastPaperSession;
  subjectName: string;
  subjectHref: string;
  watermarkName?: string;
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
}: Props) {
  const t = useTranslations("student.pastPapers");
  const sections = useMemo(() => mixedPaperSections(session.questions), [session.questions]);
  const skipped = skippedSectionB(session);
  const marked = session.theoryAssessment?.status === "marked" ? session.theoryAssessment : null;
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

  return (
    <div data-testid="mixed-past-paper-results">
      <section className={styles.panel} aria-labelledby="section-breakdown-heading">
        <h2 id="section-breakdown-heading" className={styles.panelTitle}>
          {t("sectionBreakdownTitle")}
        </h2>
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

      {theoryReview.length > 0 ? (
        <section className={styles.panel} aria-labelledby="theory-review-heading">
          <h2 id="theory-review-heading" className={styles.panelTitle}>
            {t("sectionB")}
          </h2>
          <ol className={styles.reviewList}>
            {theoryReview.map((item, index) => {
              const question = item.question as {
                questionText?: string;
                sourceNumber?: number | null;
              };
              return (
                <li key={item.attemptQuestionId} className={styles.reviewItem}>
                  <p className={styles.meta}>
                    {t("questionLabel", { number: question.sourceNumber ?? index + 1 })}
                    {!marked ? <>{" · "}<MinusCircle size={14} aria-hidden="true" />{t("theoryAwaitingMarking")}</> : null}
                  </p>
                  <RichContent
                    source={String(question.questionText ?? "")}
                    resolveAssetUrl={resolveAssetUrl}
                  />
                  {Object.entries(item.responses).map(([key, response]) => (
                    <div key={key || "root"} style={{ marginTop: "0.75rem" }}>
                      <p className={styles.hint}>{t("yourAnswer")}</p>
                      <p>{response.text.trim() || t("noResponse")}</p>
                    </div>
                  ))}
                </li>
              );
            })}
          </ol>
        </section>
      ) : null}
      </details>
    </div>
  );
}
