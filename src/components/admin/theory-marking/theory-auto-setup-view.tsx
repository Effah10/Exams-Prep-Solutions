"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";

import { AdminSelectField, type AdminSelectOption } from "@/components/admin/content/admin-select";
import { TheoryAutoGuideForm } from "@/components/admin/theory-marking/theory-auto-guide-form";
import { TheoryAutoProcessingBanner } from "@/components/admin/theory-marking/theory-auto-processing-banner";
import type { TheoryAutoProcessingStatus } from "@/lib/admin/theory-auto-processing";
import { theoryAutoSetupQuery, type TheoryAutoSetupFilters } from "@/lib/admin/theory-auto-setup";
import type { TheoryAutoSetupPage } from "@/lib/admin/theory-auto-setup-queries";
import { studentPageWindow } from "@/lib/admin/student-directory";
import { adminRoutes } from "@/lib/constants/routes";
import { cn } from "@/utils/cn";
import team from "@/components/admin/admin-team.module.css";
import directory from "@/components/admin/students/admin-students.module.css";
import styles from "@/components/admin/theory-marking/theory-marking.module.css";

export function TheoryAutoSetupView({
  page,
  filters,
  processing,
  basePath,
}: {
  page: TheoryAutoSetupPage | null;
  filters: TheoryAutoSetupFilters;
  processing: TheoryAutoProcessingStatus;
  basePath: string;
}) {
  const t = useTranslations("admin.theoryMarking");
  const filtered = Boolean(filters.subject || filters.paper);
  const subjects = page?.subjects ?? [];
  const papers = (page?.papers ?? []).filter((paper) => !filters.subject || paper.subjectId === filters.subject);
  const paperName = (title: string | null, year: number | null) => [title, year].filter(Boolean).join(" · ") || t("untitledPaper");
  const subjectOptions: AdminSelectOption[] = [{ value: "", label: t("filters.allSubjects") }, ...subjects.map((item) => ({ value: item.id, label: item.name }))];
  const paperOptions: AdminSelectOption[] = [{ value: "", label: t("filters.allPapers") }, ...papers.map((item) => ({ value: item.id, label: paperName(item.title, item.year) }))];
  const pageHref = (n: number) => `${basePath}${theoryAutoSetupQuery({ ...filters, question: "" }, n)}`;
  const openHref = (questionId: string) => `${basePath}${theoryAutoSetupQuery({ ...filters, question: questionId })}`;
  const questionHref = (questionId: string) => `${adminRoutes.questions}/${questionId}#automatic-marking`;
  const statusLabel = (status: string) => {
    if (status === "unavailable") return t("setup.statusUnavailable");
    if (status === "configured" || status === "renew" || status === "missing" || status === "unsupported") return t(`autoGuide.status.${status}`);
    return t("setup.statusUnavailable");
  };

  return (
    <div className={styles.setupPane}>
      <TheoryAutoProcessingBanner status={processing} />

      <section className={team.card}>
        <h2 className={styles.setupTitle}>{t("setup.heading")}</h2>
        <p className={styles.subtle}>{t("setup.lede")}</p>
        <p className={styles.note}>{t("setup.futureOnly")}</p>
      </section>

      <form method="get" action={basePath} className={cn(team.card, styles.toolbar)} aria-label={t("setup.filtersLabel")}>
        <input type="hidden" name="tab" value="setup" />
        <div>
          <label id="setup-subject-label" className={team.filterLabel} htmlFor="setup-subject">{t("subject")}</label>
          <AdminSelectField id="setup-subject" labelId="setup-subject-label" name="subject" defaultValue={filters.subject} options={subjectOptions} />
        </div>
        <div>
          <label id="setup-paper-label" className={team.filterLabel} htmlFor="setup-paper">{t("paper")}</label>
          <AdminSelectField id="setup-paper" labelId="setup-paper-label" name="paper" defaultValue={filters.paper} options={paperOptions} />
        </div>
        <div className={directory.toolbarActions}>
          <button className={team.primary} type="submit">{t("filters.apply")}</button>
          {filtered ? <Link className={team.ghost} href={`${basePath}?tab=setup`}>{t("filters.clear")}</Link> : null}
        </div>
      </form>

      {!page ? (
        <p className={cn(team.status, team.statusError)} role="alert">{t("setup.loadError")}</p>
      ) : page.items.length === 0 ? (
        <section className={team.card}>
          <p className={team.empty}>{filtered ? t("setup.empty") : t("setup.emptyAll")}</p>
        </section>
      ) : (
        <>
          <p className={directory.resultMeta} aria-live="polite">{t("setup.results", { count: page.total })}</p>
          <section className={cn(team.card, directory.tableWrap)}>
            <table className={team.table}>
              <thead>
                <tr>
                  <th>{t("setup.question")}</th>
                  <th>{t("subject")}</th>
                  <th>{t("setup.guideStatus")}</th>
                  <th><span className="sr-only">{t("setup.actions")}</span></th>
                </tr>
              </thead>
              <tbody>
                {page.items.map((item) => (
                  <tr key={item.questionId} data-open={filters.question === item.questionId ? "true" : undefined}>
                    <td>
                      <p className={styles.cellStrong}>{item.preview.slice(0, 120)}</p>
                      {item.paperYear || item.paperTitle ? <span className={styles.subtle}>{paperName(item.paperTitle, item.paperYear)}</span> : null}
                    </td>
                    <td className={directory.cellMuted}>{item.subjectName}</td>
                    <td>
                      <span className={styles.autoStatus} data-status={item.status === "unavailable" ? "unsupported" : item.status}>
                        {statusLabel(item.status)}
                      </span>
                    </td>
                    <td>
                      <div className={styles.setupActions}>
                        <Link className={styles.rowAction} href={openHref(item.questionId)}>{t("setup.openGuide")}</Link>
                        <Link className={styles.rowAction} href={questionHref(item.questionId)}>{t("setup.openQuestion")}</Link>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>

          {page.pageCount > 1 ? (
            <nav className={directory.pager} aria-label={t("setup.paginationLabel")}>
              {page.page > 1 ? (
                <Link className={team.secondary} href={pageHref(page.page - 1)} rel="prev"><ChevronLeft aria-hidden="true" size={16} />{t("pagination.previous")}</Link>
              ) : (
                <span className={cn(team.secondary, directory.pagerDisabled)} aria-disabled="true"><ChevronLeft aria-hidden="true" size={16} />{t("pagination.previous")}</span>
              )}
              <ol className={directory.pagerPages}>
                {studentPageWindow(page.page, page.pageCount).map((n, i) =>
                  n === null ? (
                    <li key={`gap-${i}`} className={directory.pagerGap} aria-hidden="true">…</li>
                  ) : (
                    <li key={n}>
                      <Link
                        className={cn(directory.pagerPage, n === page.page && directory.pagerCurrent)}
                        href={pageHref(n)}
                        aria-current={n === page.page ? "page" : undefined}
                      >
                        {n}
                      </Link>
                    </li>
                  ),
                )}
              </ol>
              {page.page < page.pageCount ? (
                <Link className={team.secondary} href={pageHref(page.page + 1)} rel="next">{t("pagination.next")}<ChevronRight aria-hidden="true" size={16} /></Link>
              ) : (
                <span className={cn(team.secondary, directory.pagerDisabled)} aria-disabled="true">{t("pagination.next")}<ChevronRight aria-hidden="true" size={16} /></span>
              )}
            </nav>
          ) : null}
        </>
      )}

      {filters.question ? (
        <section className={styles.setupEditor} id="automatic-marking-setup" data-testid="theory-auto-setup-editor">
          <div className={styles.setupEditorHead}>
            <h2 className={styles.setupTitle}>{t("setup.editorTitle")}</h2>
            <Link className={team.ghost} href={`${basePath}${theoryAutoSetupQuery({ ...filters, question: "" })}`}>{t("setup.closeGuide")}</Link>
          </div>
          {page?.openGuide ? (
            <TheoryAutoGuideForm initial={page.openGuide} processing={processing} showProcessing={false} />
          ) : page?.openGuideError ? (
            <p className={cn(team.status, team.statusError)} role="alert">{t("autoGuide.unavailable")}</p>
          ) : (
            <p className={styles.subtle} role="status">{t("setup.loadingGuide")}</p>
          )}
        </section>
      ) : null}
    </div>
  );
}
