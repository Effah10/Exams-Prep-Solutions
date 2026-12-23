"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";

import { AdminSelect } from "@/components/admin/content/admin-select";
import styles from "@/components/admin/content/exam-paper.module.css";
import { adminRoutes } from "@/lib/constants/routes";
import {
  EXAM_PAPER_PAGE_SIZES,
  examPaperFilterQuery,
  parseExamPaperPageSize,
  type ExamPaperFilters,
} from "@/lib/content/exam-paper-rules";
import { pageLinks } from "@/lib/content/exam-paper-search";
import { cn } from "@/utils/cn";

function hrefFor(filters: ExamPaperFilters, page: number, pageSize = filters.pageSize) {
  const query = examPaperFilterQuery({ ...filters, page, pageSize }, { includePage: true });
  return query ? `${adminRoutes.examPapers}?${query}` : adminRoutes.examPapers;
}

export function ExamPaperPagination({
  filters,
  page,
  totalPages,
  total,
  shown,
}: {
  filters: ExamPaperFilters;
  page: number;
  totalPages: number;
  total: number;
  shown: number;
}) {
  const t = useTranslations("admin.examPapers");
  const router = useRouter();
  const from = total === 0 ? 0 : (page - 1) * filters.pageSize + 1;
  const to = total === 0 ? 0 : from + shown - 1;

  return (
    <div className={styles.pager} data-testid="exam-paper-pagination">
      <p className={styles.pagerSummary} aria-live="polite" data-testid="exam-paper-showing">
        {t("showingRange", { from, to, total })}
      </p>
      <div className={styles.pagerSize}>
        <span id="exam-paper-page-size-label" className={styles.pagerSizeLabel}>{t("rowsPerPage")}</span>
        <AdminSelect
          id="exam-paper-page-size"
          labelId="exam-paper-page-size-label"
          value={String(filters.pageSize)}
          options={EXAM_PAPER_PAGE_SIZES.map((size) => ({ value: String(size), label: String(size) }))}
          onChange={(value) => router.push(hrefFor(filters, 1, parseExamPaperPageSize(value)))}
        />
      </div>
      {totalPages > 1 ? (
        <nav className={styles.pagerNav} aria-label={t("pagination")}>
          {page > 1 ? (
            <Link href={hrefFor(filters, page - 1)} className={styles.pagerStep} data-testid="exam-paper-page-previous">
              <ChevronLeft aria-hidden="true" size={16} /> <span>{t("previousPage")}</span>
            </Link>
          ) : (
            <span className={styles.pagerStep} aria-disabled="true">
              <ChevronLeft aria-hidden="true" size={16} /> <span>{t("previousPage")}</span>
            </span>
          )}
          <ol className={styles.pagerPages}>
            {pageLinks(page, totalPages).map((item, index) =>
              item === "gap" ? (
                <li key={`gap-${index}`} className={styles.pagerGap} aria-hidden="true">…</li>
              ) : (
                <li key={item}>
                  {item === page ? (
                    <span className={cn(styles.pagerPage, styles.pagerPageCurrent)} aria-current="page" aria-label={t("pageNumber", { page: item })}>
                      {item}
                    </span>
                  ) : (
                    <Link href={hrefFor(filters, item)} className={styles.pagerPage} aria-label={t("pageNumber", { page: item })} data-testid={`exam-paper-page-${item}`}>
                      {item}
                    </Link>
                  )}
                </li>
              ),
            )}
          </ol>
          {page < totalPages ? (
            <Link href={hrefFor(filters, page + 1)} className={styles.pagerStep} data-testid="exam-paper-page-next">
              <span>{t("nextPage")}</span> <ChevronRight aria-hidden="true" size={16} />
            </Link>
          ) : (
            <span className={styles.pagerStep} aria-disabled="true">
              <span>{t("nextPage")}</span> <ChevronRight aria-hidden="true" size={16} />
            </span>
          )}
        </nav>
      ) : null}
    </div>
  );
}
