"use client";

import { Check, CircleDot, Info, X } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import type { ReactNode } from "react";

import { RichContent } from "@/components/content/rich-content";
import { TheoryPartTree, TheoryStem, type TheoryContentNode } from "@/components/content/theory-question-content";
import { markLevel, type TheoryFeedback, type TheoryPartFeedback, type TheoryQuestionFeedback } from "@/lib/student/past-papers/theory-feedback";
import { cn } from "@/utils/cn";

import practice from "@/components/student/practice/practice.module.css";
import styles from "./theory-feedback.module.css";

type ResolveAssetUrl = (src: string) => string | null | undefined;
type AnswerNode = TheoryContentNode & { answerable?: boolean };

const ICONS = { full: Check, partial: CircleDot, none: X } as const;

export function TheoryMarkBadge({ awarded, maximum }: { awarded: number; maximum: number }) {
  const t = useTranslations("student.pastPapers.feedback");
  const format = useFormatter();
  const level = markLevel(awarded, maximum);
  const Icon = ICONS[level];
  return (
    <span className={styles.mark} data-level={level}>
      <Icon size={14} aria-hidden="true" />
      {t("marks", { awarded: format.number(awarded), maximum: format.number(maximum) })}
      <span className={styles.srOnly}>{t(`level.${level}`)}</span>
    </span>
  );
}

function Note({ title, tone, children }: { title: string; tone?: "good" | "wrong" | "next" | "answer"; children: ReactNode }) {
  return (
    <div className={styles.note} data-tone={tone}>
      <dt>{title}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function PartFeedback({ part, showMark, resolveAssetUrl }: { part: TheoryPartFeedback; showMark: boolean; resolveAssetUrl?: ResolveAssetUrl }) {
  const t = useTranslations("student.pastPapers.feedback");
  const hasNotes = part.feedback || part.mistakes || part.improvement || part.correctAnswer;
  if (!hasNotes && !(showMark && part.awarded !== null)) return null;
  const level = part.awarded === null ? "none" : markLevel(part.awarded, part.maximum);
  return (
    <div className={styles.part} data-testid="theory-part-feedback" data-part={part.key || "whole"}>
      {showMark && part.awarded !== null ? <TheoryMarkBadge awarded={part.awarded} maximum={part.maximum} /> : null}
      {hasNotes ? (
        <dl className={styles.notes}>
          {part.feedback ? <Note title={t(level === "none" ? "assessment" : "earned")} tone={level === "none" ? undefined : "good"}>{part.feedback}</Note> : null}
          {part.mistakes ? <Note title={t("mistakes")} tone="wrong">{part.mistakes}</Note> : null}
          {part.improvement ? <Note title={t("improve")} tone="next">{part.improvement}</Note> : null}
          {part.correctAnswer ? (
            <Note title={t("correctAnswer")} tone="answer"><RichContent source={part.correctAnswer} resolveAssetUrl={resolveAssetUrl} /></Note>
          ) : null}
        </dl>
      ) : null}
    </div>
  );
}

/** One question after release: question, the student's answers, marks per part, explanations and the model answer. */
export function TheoryFeedbackQuestion({
  number,
  questionText,
  nodes,
  responses,
  feedback,
  awarded,
  maximum,
  comment,
  resolveAssetUrl,
}: {
  number: number;
  questionText: string;
  nodes: AnswerNode[];
  responses: Record<string, { text: string } | undefined>;
  feedback: TheoryQuestionFeedback | null;
  awarded: number | null;
  maximum: number | null;
  /** A teacher's comment, or the summary when no detailed feedback was stored. */
  comment: string | null;
  resolveAssetUrl?: ResolveAssetUrl;
}) {
  const t = useTranslations("student.pastPapers");
  const parts = new Map(feedback?.parts.map((part) => [part.key, part]) ?? []);
  const inTree = new Set(nodes.map((node) => node.key));
  const several = (feedback?.parts.length ?? 0) > 1;
  const outside = feedback?.parts.filter((part) => !inTree.has(part.key)) ?? [];
  const summary = feedback?.summary ?? comment;
  return (
    <div className={practice.questionSurface}>
      <div className={practice.responseHead}>
        <h2 className={practice.responseTitle} id={`theory-question-${number}`}>{t("questionLabel", { number })}</h2>
        {awarded !== null && maximum !== null ? <TheoryMarkBadge awarded={awarded} maximum={maximum} /> : null}
      </div>
      <div className={practice.questionBlock}>
        <p className={practice.theoryLabel}>{t("questionPrompt")}</p>
        <TheoryStem stem={questionText} nodes={nodes} className={practice.questionPrompt} resolveAssetUrl={resolveAssetUrl} />
      </div>
      <TheoryPartTree
        nodes={nodes}
        classNames={{ part: practice.theoryReviewPart, label: practice.theoryLabel, prompt: practice.partPrompt }}
        resolveAssetUrl={resolveAssetUrl}
        renderAnswer={(node) => {
          const part = parts.get(node.key);
          const answer = responses[node.key]?.text.trim();
          if (!node.answerable && !part) return null;
          return (
            <>
              {node.answerable ? (
                <div className={practice.answerBlock}>
                  <p className={practice.theoryLabel}>{t("yourAnswer")}</p>
                  <p className={cn(practice.responseText, !answer && styles.blank)}>{answer || t("noResponse")}</p>
                </div>
              ) : null}
              {part ? <PartFeedback part={part} showMark={several} resolveAssetUrl={resolveAssetUrl} /> : null}
            </>
          );
        }}
      />
      {outside.map((part) => <PartFeedback key={part.key || "whole"} part={part} showMark={several} resolveAssetUrl={resolveAssetUrl} />)}

      {feedback?.aspects.length ? (
        <div className={styles.tableWrap}>
          <table className={styles.aspects} data-testid="theory-aspects">
            <caption>{t("feedback.aspectsTitle")}</caption>
            <tbody>
              {feedback.aspects.map((aspect) => (
                <tr key={aspect.name}>
                  <th scope="row">{aspect.name}{aspect.comment ? <span>{aspect.comment}</span> : null}</th>
                  <td><TheoryMarkBadge awarded={aspect.awarded} maximum={aspect.maximum} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      {feedback?.unanswered ? <p className={practice.hint}>{t("feedback.unanswered")}</p> : null}
      {summary || feedback?.strengths.length || feedback?.improvements.length ? (
        <div className={practice.markerComment} data-testid="theory-question-summary">
          <p className={practice.theoryLabel}>{t("feedback.overall")}</p>
          {summary ? <p className={practice.responseText}>{summary}</p> : null}
          <div className={styles.lists}>
            {feedback?.strengths.length ? (
              <div><h3>{t("feedback.strengths")}</h3><ul>{feedback.strengths.map((item) => <li key={item}>{item}</li>)}</ul></div>
            ) : null}
            {feedback?.improvements.length ? (
              <div><h3>{t("feedback.improvements")}</h3><ul>{feedback.improvements.map((item) => <li key={item}>{item}</li>)}</ul></div>
            ) : null}
          </div>
        </div>
      ) : null}
      {feedback?.modelAnswer ? (
        <details className={styles.model} data-testid="theory-model-answer">
          <summary>{t("feedback.modelAnswer")}</summary>
          <RichContent source={feedback.modelAnswer} resolveAssetUrl={resolveAssetUrl} />
        </details>
      ) : feedback?.exampleAnswer ? (
        <details className={styles.model} data-testid="theory-example-answer">
          <summary>{t("feedback.exampleAnswer")}</summary>
          <p className={practice.hint}>{t("feedback.exampleNote")}</p>
          <RichContent source={feedback.exampleAnswer} />
        </details>
      ) : null}
    </div>
  );
}

/** What to do with the result. How it was marked stays one click away, in full. */
export function TheoryPracticeNotice({ feedback }: { feedback: TheoryFeedback }) {
  const t = useTranslations("student.pastPapers.feedback");
  return (
    <div className={styles.guidance} data-testid="theory-guidance">
      <p>{t("guidance")}</p>
      {feedback.practiceMarks ? <p className={styles.guidanceNote} data-testid="theory-practice-marks">{t("practiceMarksNote")}</p> : null}
      {feedback.markedByAi ? (
        <details className={styles.about} data-testid="theory-assessment-info">
          <summary><Info size={15} aria-hidden="true" />{t("aboutTitle")}</summary>
          <p>{t("aboutAi")}</p>
          {feedback.practiceMarks ? <p>{t("aboutPracticeMarks")}</p> : null}
        </details>
      ) : null}
    </div>
  );
}
