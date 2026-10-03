"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";

import { AdminSelect } from "@/components/admin/content/admin-select";
import type { QuestionFilters } from "@/lib/content/question-rules";
import styles from "@/components/admin/content/question-bank.module.css";

const TAB_LIMIT = 6;

export type QuestionBankPaperLink = { id: string; title: string; href: string };

export function QuestionBankPaperNav({
  filters,
  papers,
  allHref,
}: {
  filters: QuestionFilters;
  papers: QuestionBankPaperLink[];
  allHref: string;
}) {
  const t = useTranslations("admin.questionBank");
  const router = useRouter();

  if (papers.length <= TAB_LIMIT) {
    return (
      <nav className={styles.paperTabs} aria-label={t("paperTabs")}>
        <Link href={allHref} className={styles.paperTab} data-active={!filters.examPaperId || undefined}>
          {t("allQuestions")}
        </Link>
        {papers.map((paper) => (
          <Link
            key={paper.id}
            href={paper.href}
            className={styles.paperTab}
            data-active={filters.examPaperId === paper.id || undefined}
          >
            {paper.title}
          </Link>
        ))}
      </nav>
    );
  }

  return (
    <div className={styles.paperPicker}>
      <Link href={allHref} className={styles.paperTab} data-active={!filters.examPaperId || undefined}>
        {t("allQuestions")}
      </Link>
      <label className={styles.paperSelect}>
        <span className="sr-only">{t("paperPickerLabel")}</span>
        <AdminSelect
          id="bank-paper-picker"
          labelId="bank-paper-picker-label"
          value={filters.examPaperId || ""}
          onChange={(value) => {
            router.push(papers.find((paper) => paper.id === value)?.href ?? allHref);
          }}
          options={[
            { value: "", label: t("paperPickerPlaceholder") },
            ...papers.map((paper) => ({ value: paper.id, label: paper.title })),
          ]}
        />
      </label>
    </div>
  );
}
