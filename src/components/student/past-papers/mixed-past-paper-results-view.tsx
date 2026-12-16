"use client";

import { MinusCircle } from "lucide-react";
import { useTranslations } from "next-intl";
import { useMemo } from "react";

import { RichContent } from "@/components/content/rich-content";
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

function reviewChildren(nodes: TheoryAnswerNode[], parentKey: string | null) {
  return nodes
    .filter((node) => node.parentKey === parentKey)
    .sort((left, right) => left.displayOrder - right.displayOrder || left.key.localeCompare(right.key));
}

function TheoryReviewNodes({
  nodes,
  questionText,
  responses,
  resolveAssetUrl,
  yourAnswer,
  noResponse,
}: {
  nodes: TheoryAnswerNode[];
  questionText: string;
  responses: TheoryResponseMap;
  resolveAssetUrl?: (src: string) => string | null;
  yourAnswer: string;
  noResponse: string;
}) {
  const render = (node: TheoryAnswerNode) => (
    <div key={node.key || "root"} style={{ marginTop: "0.75rem" }}>
      {node.label ? <p className={styles.theoryLabel}>({node.label})</p> : null}
      {node.prompt && node.prompt !== questionText ? (
        <RichContent source={node.prompt} className={styles.theoryPrompt} resolveAssetUrl={resolveAssetUrl} />
      ) : null}
      {node.answerable ? (
        <>
          <p className={styles.hint}>{yourAnswer}</p>
          <p>{responses[node.key]?.text.trim() || noResponse}</p>
        </>
      ) : null}
      {reviewChildren(nodes, node.key).map(render)}
    </div>
  );
  const roots = reviewChildren(nodes, null);
  if (roots.length) return <>{roots.map(render)}</>;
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
                  <RichContent
                    source={String(question.questionText ?? "")}
                    resolveAssetUrl={resolveAssetUrl}
                  />
                  <TheoryReviewNodes
                    nodes={reviewNodes(question.nodes)}
                    questionText={String(question.questionText ?? "")}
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
