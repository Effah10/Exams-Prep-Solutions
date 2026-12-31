"use client";

import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import type { TrendRow } from "@/lib/student/progress/queries";
import styles from "./student-progress.module.css";

export function PerformanceTrend({ rows, subjects }: {
  rows: TrendRow[] | null;
  subjects: { id: string; name: string }[];
}) {
  const t = useTranslations("student.progress");
  const locale = useLocale();
  const [days, setDays] = useState(30);
  const [subject, setSubject] = useState("");
  const [kind, setKind] = useState<TrendRow["kind"]>("objective");
  const [today] = useState(() => new Date().toISOString().slice(0, 10));
  const first = Date.parse(today) - (days - 1) * 86400000;
  const daily = new Map<string, { sum: number; count: number }>();
  let total = 0;
  let count = 0;
  for (const row of rows ?? []) {
    if (row.kind !== kind || (subject && row.subject_id !== subject) || Date.parse(row.day) < first) continue;
    const bucket = daily.get(row.day) ?? { sum: 0, count: 0 };
    bucket.count += row.assessments;
    bucket.sum += Number(row.total_percent);
    daily.set(row.day, bucket);
    total += Number(row.total_percent);
    count += row.assessments;
  }
  const date = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" });
  const percent = new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 1 });
  return (
    <section className={styles.panel}>
      <h2>{t("trendTitle")}</h2>
      <div className={styles.trendControls}>
        <select aria-label={t("trendTitle")} value={days} onChange={event => setDays(Number(event.target.value))}>
          {[7,30,90].map(value => <option key={value} value={value}>{t("trendDays", { days: value })}</option>)}
        </select>
        <select aria-label={t("allSubjects")} value={subject} onChange={event => setSubject(event.target.value)}>
          <option value="">{t("allSubjects")}</option>
          {subjects.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select>
        {(["objective","theory"] as const).map(value => (
          <button key={value} type="button" aria-pressed={kind === value} onClick={() => setKind(value)}>
            {t(value === "objective" ? "trendObjective" : "trendTheory")}
          </button>
        ))}
      </div>
      <div aria-live="polite">
        {count ? <div className={styles.trendStats}>
          <span>{t("trendAverage")}<strong>{percent.format(total / count / 100)}</strong></span>
          <span>{t("trendCompleted")}<strong>{count}</strong></span>
        </div> : <p className={styles.note}>{t(rows ? "trendEmpty" : "errorBody")}</p>}
      </div>
      {count > 0 && <>
        <div className={styles.plot}>
          <div aria-hidden="true">{[100,75,50,25,0].map(n => <span key={n}>{n}%</span>)}</div>
          <div className={styles.trendBars}>
            {Array.from(daily, ([day, bucket]) => {
              const score = bucket.sum / bucket.count;
              const label = [date.format(new Date(day)), percent.format(score / 100), t("trendCompleted") + " " + bucket.count].join(" · ");
              return <button key={day} aria-label={label} type="button">
                <span style={{height: score + "%"}} />
                <small>{day.slice(5)}</small>
                <span role="tooltip">{label}</span>
              </button>;
            })}
          </div>
        </div>
        <p className={styles.note}>{t("trendMethod")}</p>
      </>}
    </section>
  );
}
