"use client";

import { MinusCircle } from "lucide-react";
import { useTranslations } from "next-intl";
import { markResultViewedAction } from "@/lib/student/results/viewed-actions";
import { useStudentResultsUnread } from "../results/results-unread-provider";
import { useEffect, useMemo } from "react";

import { TheoryPartTree, TheoryStem } from "@/components/content/theory-question-content";
import { PracticeResultsView } from "@/components/student/practice/practice-results-view";
import { buildResolveAssetUrl } from "@/lib/content/eps-assets";
import type { PastPaperSession, TheoryAnswerNode, TheoryResponseMap } from "@/lib/student/past-papers/types";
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

function TheoryReviewNodes({
  nodes,
  responses,
  resolveAssetUrl,
  yourAnswer,
  noResponse,
}: {
  nodes: TheoryAnswerNode[];
  responses: TheoryResponseMap;
  resolveAssetUrl?: (src: string) => string | null;
  yourAnswer: string;
  noResponse: string;
}) {
  if (nodes.some((node) => node.parentKey === null)) {
    return (
      <TheoryPartTree
        nodes={nodes}
        classNames={{ part: styles.theoryReviewPart, label: styles.theoryLabel, prompt: styles.theoryPrompt }}
        resolveAssetUrl={resolveAssetUrl}
        renderAnswer={(node) =>
          node.answerable ? (
            <>
              <p className={styles.hint}>{yourAnswer}</p>
              <p>{responses[node.key]?.text.trim() || noResponse}</p>
            </>
          ) : null
        }
      />
    );
  }
  return (
    <>
      {Object.entries(responses).map(([key, response]) => (
        <div key={key || "root"} style={{ marginTop: "0.75rem" }}>
          <p className={styles.hint}>{yourAnswer}</p>
          <p>{response.text.trim() || noResponse}</p>
        </div>
      ))}
    </>
  );
}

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
                nodes?: unknown;
              };
              return (
                <li key={item.attemptQuestionId} className={styles.reviewItem}>
                  <p className={styles.meta}>
                    {t("questionLabel", { number: question.sourceNumber ?? index + 1 })}
                    {!marked ? <>{" · "}<MinusCircle size={14} aria-hidden="true" />{t("theoryAwaitingMarking")}</> : null}
                  </p>
                  <TheoryStem
                    stem={String(question.questionText ?? "")}
                    nodes={reviewNodes(question.nodes)}
                    resolveAssetUrl={resolveAssetUrl}
                  />
                  <TheoryReviewNodes
                    nodes={reviewNodes(question.nodes)}
                    responses={item.responses}
                    resolveAssetUrl={resolveAssetUrl}
                    yourAnswer={t("yourAnswer")}
                    noResponse={t("noResponse")}
                  />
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
