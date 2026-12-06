"use client";

import { MinusCircle } from "lucide-react";
import { useTranslations } from "next-intl";
import { useMemo } from "react";

import { RichContent } from "@/components/content/rich-content";
import { PracticeResultsView } from "@/components/student/practice/practice-results-view";
import { buildResolveAssetUrl } from "@/lib/content/eps-assets";
import type { PastPaperSession } from "@/lib/student/past-papers/types";
import { mixedPaperSections, pastPaperQuestionAnswered } from "@/lib/student/past-papers/types";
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
  const theoryReview = session.theoryReview ?? [];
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
        {theoryReview.length > 0 ? (
          <p className={styles.hint} data-testid="theory-awaiting-marking">
            {t("theoryAwaitingMarking")}
          </p>
        ) : null}
        <ul className={styles.sectionCardList}>
          {sections.map((section) => {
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
                      ? t("theoryAwaitingMarking")
                      : `${answered} / ${items.length}`}
                  </p>
                </div>
              </li>
            );
          })}
        </ul>
      </section>

      <div data-testid="review-full-paper">
        <PracticeResultsView
          subjectName={subjectName}
          subjectHref={subjectHref}
          practiseAgainHref={subjectHref}
          timingLabel={t("reviewFullPaper")}
          repeatLabel={t("backToPapers")}
          session={objectiveSession}
          watermarkName={watermarkName}
        />
      </div>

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
                    {" · "}
                    <MinusCircle size={14} aria-hidden="true" />
                    {t("theoryAwaitingMarking")}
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
    </div>
  );
}
