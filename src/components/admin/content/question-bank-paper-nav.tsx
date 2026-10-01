"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";

import { AdminSelect } from "@/components/admin/content/admin-select";
import { questionFilterQuery, type QuestionFilters } from "@/lib/content/question-rules";
import type { QuestionBankPaperTab } from "@/lib/content/question-supabase";
import type { QuestionRoutes } from "@/components/admin/content/content-routes";
import styles from "@/components/admin/content/question-bank.module.css";

const TAB_LIMIT = 6;

export function QuestionBankPaperNav({
  filters,
  papers,
  routes,
}: {
  filters: QuestionFilters;
  papers: QuestionBankPaperTab[];
  routes: QuestionRoutes;
}) {
  const t = useTranslations("admin.questionBank");
  const router = useRouter();
  const allHref = routes.bank(questionFilterQuery({ ...filters, examPaperId: "", page: 1 }));

  if (papers.length <= TAB_LIMIT) {
    return (
      <nav className={styles.paperTabs} aria-label={t("paperTabs")}>
        <Link href={allHref} className={styles.paperTab} data-active={!filters.examPaperId || undefined}>
          {t("allQuestions")}
        </Link>
        {papers.map((paper) => (
          <Link
            key={paper.id}
            href={routes.bank(questionFilterQuery({ ...filters, examPaperId: paper.id, page: 1 }))}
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
            router.push(routes.bank(questionFilterQuery({ ...filters, examPaperId: value, page: 1 })));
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
