"use client";

import { useEffect, useRef, useState } from "react";
import { useFormatter, useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { useStudentResultsUnread } from "@/components/student/results/results-unread-provider";
import { progressResultsHref } from "@/lib/student/progress/links";
import { acknowledgeProgressResultsAction } from "@/lib/student/results/acknowledge-actions";
import type { ProgressNewResult } from "@/lib/student/results/progress-notifications";
import { formatNumber } from "@/i18n/display";

import styles from "./student-progress.module.css";

export function ProgressNewResults({
  results,
  locale,
}: {
  results: ProgressNewResult[];
  locale: string;
}) {
  const t = useTranslations("student.progress");
  const format = useFormatter();
  const { setCount, refresh } = useStudentResultsUnread();
  const acknowledged = useRef(false);
  const [highlightIds] = useState(() => new Set(results.map((item) => item.attemptId)));

  useEffect(() => {
    if (acknowledged.current || results.length === 0) return;
    acknowledged.current = true;
    const ids = results.map((item) => item.attemptId);
    void acknowledgeProgressResultsAction(ids).then((result) => {
      if (!result.ok) {
        refresh();
        return;
      }
      setCount(result.remaining);
    });
  }, [refresh, results, setCount]);

  if (results.length === 0) return null;

  return (
    <section className={styles.newResults} aria-labelledby="progress-new-results" data-testid="progress-new-results">
      <div className={styles.newResultsHead}>
        <h2 id="progress-new-results">{t("newResultsTitle")}</h2>
        <p>{t("newResultsBody")}</p>
      </div>
      <ul className={styles.newResultsList}>
        {results.map((item) => {
          const highlighted = highlightIds.has(item.attemptId);
          const score = item.awarded != null && item.maximum != null
            ? t("newResultsScore", {
                awarded: formatNumber(item.awarded, locale),
                maximum: formatNumber(item.maximum, locale),
                percentage: item.percentage == null ? "—" : formatNumber(item.percentage, locale),
              })
            : t("none");
          const title = item.title
            || t("newResultsPaperFallback", { year: item.year ?? "—" });
          return (
            <li
              key={item.attemptId}
              className={highlighted ? styles.newResultsItemHighlight : styles.newResultsItem}
              data-highlighted={highlighted ? "true" : "false"}
            >
              <div>
                <p className={styles.newResultsSubject}>{item.subjectName}</p>
                <h3>{title}</h3>
                <p className={styles.newResultsMeta}>
                  <span className={styles.newResultsBadge}>
                    {item.paperType === "theory" ? t("newResultsTheory") : t("newResultsObjective")}
                  </span>
                  <span>{score}</span>
                  {item.releasedAt ? (
                    <span>
                      {format.dateTime(new Date(item.releasedAt), { dateStyle: "medium", timeStyle: "short" })}
                    </span>
                  ) : null}
                </p>
              </div>
              <Button href={progressResultsHref(item.learningMode, item.attemptId)} className="!min-h-9">
                {t("resultReadyAction")}
              </Button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
