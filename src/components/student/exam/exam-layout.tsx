"use client";

import type { ReactNode } from "react";
import { useTranslations } from "next-intl";

import { RichContent } from "@/components/content/rich-content";
import type { QuestionLayout } from "@/lib/student/attempt-layout";
import { countWords } from "@/lib/student/attempt-layout";

import styles from "@/components/student/exam/exam-layout.module.css";

/** Part and section heading from the structure frozen when the attempt started. */
export function ExamSectionHeading({ layout }: { layout: QuestionLayout }) {
  const t = useTranslations("student.examLayout");
  const position = layout.position;
  if (!position) return null;
  const { part, section } = position;
  const line = [part.label, part.title, section.label !== part.label ? section.label : null, section.title]
    .filter((value, index, all): value is string => Boolean(value) && all.indexOf(value) === index)
    .join(" · ");
  const count = section.to - section.from + 1;
  const rule = section.rule.mode === "choose"
    ? t("ruleChoose", { pick: section.rule.pick, count })
    : count > 1 ? t("ruleAll", { from: section.from, to: section.to }) : t("ruleAllOne");
  const instructions = section.instructions ?? (position.firstInSection ? part.instructions : undefined);
  return (
    <header className={styles.heading} data-testid="exam-section-heading">
      <p className={styles.headingLine}>{line}</p>
      {rule ? <p className={styles.headingRule}>{rule}</p> : null}
      {instructions ? <p className={styles.instructions}>{instructions}</p> : null}
    </header>
  );
}

/** Question content beside its shared passage on wide screens; a collapsible panel on small screens. */
export function PassageSplit({ layout, children }: { layout: QuestionLayout; children: ReactNode }) {
  const t = useTranslations("student.examLayout");
  const passage = layout.passage;
  return (
    <div className={styles.split} data-passage={passage ? "true" : "false"}>
      {passage ? (
        <details className={styles.passage} open data-testid="exam-passage">
          <summary>{passage.title ?? t("passage")}</summary>
          <div className={styles.passageBody}>
            {layout.passageContinues ? <p className={styles.passageNote}>{t("passageContinues")}</p> : null}
            <RichContent source={passage.body} />
          </div>
        </details>
      ) : null}
      <div>{children}</div>
    </div>
  );
}

export function WordCount({ text, id }: { text: string; id?: string }) {
  const t = useTranslations("student.examLayout");
  return <p className={styles.wordCount} id={id} data-testid="word-count">{t("wordCount", { count: countWords(text) })}</p>;
}

export function showsWordCount(layout: QuestionLayout): boolean {
  const kind = layout.position?.section.kind;
  return kind === "essay" || kind === "summary";
}
