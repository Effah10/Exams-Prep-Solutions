"use client";

import { useTranslations } from "next-intl";

import { RichContent, RichInline } from "@/components/content/rich-content";
import { optionLetter, totalMarks, type QuestionKind } from "@/lib/content/question-rules";
import styles from "@/components/admin/content/question-bank.module.css";

export type PreviewQuestion = {
  questionType: QuestionKind;
  questionText: string;
  options: string[];
  correctIndex: number;
  explanation: string;
  modelAnswer: string;
  points: { text: string; marks: string | number }[];
};

/** How a student sees the question, rendered with the same formatting as the student pages. */
export function QuestionPreview({
  question,
  subjectName,
  topicName,
  showAnswers,
  resolveAssetUrl,
}: {
  question: PreviewQuestion;
  subjectName: string;
  topicName: string;
  showAnswers: boolean;
  resolveAssetUrl?: (src: string) => string | null;
}) {
  const t = useTranslations("admin.questionBank.preview");
  const objective = question.questionType === "objective";
  const points = question.points.filter((point) => point.text.trim());

  return (
    <div className={styles.studentCard}>
      <div className={styles.studentMeta}>
        <span className={styles.studentBadge}>{objective ? t("objectiveBadge") : t("theoryBadge")}</span>
        <span>{[subjectName, topicName].filter(Boolean).join(" · ") || t("noPlace")}</span>
      </div>

      {question.questionText.trim() ? (
        <RichContent source={question.questionText} className={styles.studentQuestion} resolveAssetUrl={resolveAssetUrl} />
      ) : (
        <p className={styles.placeholder}>{t("noQuestion")}</p>
      )}

      {objective ? (
        <ul className={styles.studentOptions} aria-label={t("optionsLabel")}>
          {question.options.map((option, index) => {
            const correct = showAnswers && index === question.correctIndex && option.trim() !== "";
            return (
              <li key={index} className={styles.studentOption} data-correct={correct ? "true" : undefined}>
                <span className={styles.letter} aria-hidden="true">
                  {optionLetter(index)}
                </span>
                <span className={styles.studentOptionText}>
                  <span className={styles.sr}>{optionLetter(index)}. </span>
                  {option.trim() ? <RichInline source={option} /> : <span className={styles.placeholder}>{t("noOption")}</span>}
                  {correct ? <span className={styles.correctFlag}>{t("correct")}</span> : null}
                </span>
              </li>
            );
          })}
        </ul>
      ) : (
        <div className={styles.answerBox} aria-hidden="true">
          {t("answerSpace")}
        </div>
      )}

      {showAnswers ? (
        objective ? (
          <div className={styles.reveal}>
            <p className={styles.revealTitle}>{t("explanation")}</p>
            {question.explanation.trim() ? <RichContent source={question.explanation} resolveAssetUrl={resolveAssetUrl} /> : <p className={styles.placeholder}>{t("noExplanation")}</p>}
          </div>
        ) : (
          <>
            <div className={styles.reveal}>
              <p className={styles.revealTitle}>{t("modelAnswer")}</p>
              {question.modelAnswer.trim() ? <RichContent source={question.modelAnswer} resolveAssetUrl={resolveAssetUrl} /> : <p className={styles.placeholder}>{t("noModelAnswer")}</p>}
            </div>
            <div className={styles.reveal}>
              <p className={styles.revealTitle}>{t("markingScheme")}</p>
              {points.length ? (
                <ul className={styles.scheme}>
                  {points.map((point, index) => (
                    <li key={index}>
                      <RichInline source={point.text} />
                      <span className={styles.schemeMarks}>{t("marks", { count: Number(point.marks) || 0 })}</span>
                    </li>
                  ))}
                  <li className={styles.schemeTotal}>
                    <span>{t("total")}</span>
                    <span className={styles.schemeMarks}>{t("marks", { count: totalMarks(points) })}</span>
                  </li>
                </ul>
              ) : (
                <p className={styles.placeholder}>{t("noPoints")}</p>
              )}
            </div>
          </>
        )
      ) : null}
    </div>
  );
}
