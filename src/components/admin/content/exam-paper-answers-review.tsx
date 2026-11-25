"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { useTranslations } from "next-intl";

import common from "@/components/admin/content/admin-content.module.css";
import styles from "@/components/admin/content/exam-paper.module.css";
import {
  approvePaperTheoryAnswerAction,
  listPaperAnswerReviewsAction,
} from "@/lib/content/paper-answers-actions";
import type { MarksSource, PaperAnswerReviewRow } from "@/lib/content/paper-answers-review";
import { adminRoutes } from "@/lib/constants/routes";
import { cn } from "@/utils/cn";

function sourceLabel(t: ReturnType<typeof useTranslations>, source: MarksSource) {
  return t(`answersReview.sources.${source}`);
}

function ReviewCard({
  paperId,
  row,
  readOnly,
  onApproved,
}: {
  paperId: string;
  row: PaperAnswerReviewRow;
  readOnly: boolean;
  onApproved: (questionId: string, updatedAt: string) => void;
}) {
  const t = useTranslations("admin.examPapers");
  const [modelAnswer, setModelAnswer] = useState(row.modelAnswer);
  const [points, setPoints] = useState(row.points.length ? row.points : [{ text: "", marks: row.printedMarks ?? row.paperMarks ?? 1 }]);
  const [updatedAt, setUpdatedAt] = useState(row.updatedAt);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const maximum = row.printedMarks ?? row.paperMarks;
  const editHref = `${adminRoutes.questions}/${row.questionId}`;

  const approve = () => {
    setError(null);
    startTransition(async () => {
      const result = await approvePaperTheoryAnswerAction({
        paperId,
        questionId: row.questionId,
        modelAnswer,
        points,
        expectedUpdatedAt: updatedAt,
      });
      if ("error" in result) {
        setError(t(`answersReview.errors.${result.error}`));
        return;
      }
      setUpdatedAt(result.updatedAt);
      onApproved(row.questionId, result.updatedAt);
    });
  };

  return (
    <article className={styles.member} data-testid={`paper-answer-review-${row.questionId}`}>
      <div className={styles.memberBody}>
        <p className={styles.preview}>
          {row.sourceNumber != null ? t("questionCode", { number: row.sourceNumber }) : null}
          {row.sourceNumber != null ? " · " : null}
          {row.promptSnippet}
        </p>
        <p className={styles.memberMeta}>
          <span>{sourceLabel(t, row.marksSource)}</span>
          {maximum != null ? <span>{t("marksMeta", { marks: maximum })}</span> : <span>{t("noMarks")}</span>}
          {row.hasStaffModelAnswer && row.hasStaffPoints ? <span>{t("answersReview.approved")}</span> : null}
        </p>
        <label className={common.label}>
          {t("answersReview.modelAnswer")}
          <textarea
            className={common.input}
            rows={4}
            value={modelAnswer}
            disabled={readOnly || pending}
            onChange={(event) => setModelAnswer(event.target.value)}
          />
        </label>
        <div className={styles.dialogStack}>
          <span className={common.label}>{t("answersReview.markingPoints")}</span>
          {points.map((point, index) => (
            <div key={index} className={styles.inlineForm}>
              <input
                className={common.input}
                value={point.text}
                disabled={readOnly || pending}
                placeholder={t("answersReview.pointText")}
                onChange={(event) =>
                  setPoints((current) => current.map((rowPoint, rowIndex) => (rowIndex === index ? { ...rowPoint, text: event.target.value } : rowPoint)))
                }
              />
              <input
                className={common.input}
                type="number"
                min={0.25}
                step={0.25}
                value={point.marks}
                disabled={readOnly || pending}
                aria-label={t("answersReview.pointMarks")}
                onChange={(event) =>
                  setPoints((current) =>
                    current.map((rowPoint, rowIndex) =>
                      rowIndex === index ? { ...rowPoint, marks: Number(event.target.value) || 0 } : rowPoint,
                    ),
                  )
                }
              />
            </div>
          ))}
          {!readOnly ? (
            <button
              type="button"
              className={cn(styles.btn, styles.btnSecondary)}
              disabled={pending}
              onClick={() => setPoints((current) => [...current, { text: "", marks: 1 }])}
            >
              {t("answersReview.addPoint")}
            </button>
          ) : null}
        </div>
        {error ? (
          <p className={styles.error} role="alert">
            {error}
          </p>
        ) : null}
        <div className={styles.dialogFoot}>
          <Link href={editHref} className={cn(styles.btn, styles.btnSecondary)}>
            {t("editQuestion")}
          </Link>
          {!readOnly ? (
            <button type="button" className={cn(styles.btn, styles.btnPrimary)} disabled={pending} onClick={approve} data-testid="paper-answer-approve">
              {pending ? t("saving") : t("answersReview.approve")}
            </button>
          ) : null}
        </div>
      </div>
    </article>
  );
}

export function ExamPaperAnswersReview({
  paperId,
  readOnly,
}: {
  paperId: string;
  readOnly: boolean;
}) {
  const t = useTranslations("admin.examPapers");
  const router = useRouter();
  const [rows, setRows] = useState<PaperAnswerReviewRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    startTransition(async () => {
      const result = await listPaperAnswerReviewsAction(paperId);
      if ("error" in result) {
        setError(t("answersReview.errors.loadFailed"));
        setRows([]);
        return;
      }
      setRows(result.rows);
    });
  }, [paperId, t]);

  return (
    <section className={styles.panel} aria-labelledby="paper-answers-title" data-testid="paper-answers-review">
      <div className={styles.panelHead}>
        <div>
          <h2 id="paper-answers-title">{t("answersReview.title")}</h2>
          <p className={styles.meta}>{t("answersReview.lede")}</p>
        </div>
      </div>
      {pending && !rows ? <p className={styles.meta}>{t("answersReview.loading")}</p> : null}
      {error ? (
        <p className={styles.error} role="alert">
          {error}
        </p>
      ) : null}
      {rows?.length === 0 ? <p className={styles.meta}>{t("answersReview.empty")}</p> : null}
      {rows?.length ? (
        <div className={styles.memberList}>
          {rows.map((row) => (
            <ReviewCard
              key={row.questionId}
              paperId={paperId}
              row={row}
              readOnly={readOnly}
              onApproved={() => router.refresh()}
            />
          ))}
        </div>
      ) : null}
    </section>
  );
}
