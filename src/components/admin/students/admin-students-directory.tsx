"use client";

import { ChevronLeft, ChevronRight, Search } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import type { MouseEvent } from "react";

import { AdminSelectField, type AdminSelectOption } from "@/components/admin/content/admin-select";
import { StudentAvatar } from "@/components/admin/students/student-avatar";
import { displayCountryName } from "@/i18n/display";
import type { AdminStudentDirectory, AdminStudentSummary } from "@/lib/admin/student-access";
import { studentDirectoryQuery, studentPageWindow, type AdminStudentFilters } from "@/lib/admin/student-directory";
import { cn } from "@/utils/cn";
import team from "@/components/admin/admin-team.module.css";
import content from "@/components/admin/content/admin-content.module.css";
import styles from "@/components/admin/students/admin-students.module.css";

export function AdminStudentsDirectory({
  directory,
  filters,
  basePath,
  notice,
}: {
  directory: AdminStudentDirectory | null;
  filters: AdminStudentFilters;
  basePath: string;
  notice?: string | null;
}) {
  const t = useTranslations("admin.students");
  const tCandidate = useTranslations("student.candidate");
  const locale = useLocale();
  const f = useFormatter();
  const router = useRouter();

  const filtered =
    Boolean(filters.q) || filters.access !== "all" || filters.status !== "all" || Boolean(filters.candidate) || Boolean(filters.country);
  const filtersAvailable = directory?.filtersAvailable !== false;
  const candidateTypes = directory?.candidateTypes.length ? directory.candidateTypes : ["school", "private"];
  const countries = [...new Set([...(directory?.countries ?? []), ...(filters.country ? [filters.country] : [])])];

  const accessOptions: AdminSelectOption[] = [
    { value: "", label: t("filters.allAccess") },
    { value: "active", label: t("filters.accessActive"), tone: "green" },
    { value: "none", label: t("filters.accessNone"), tone: "muted" },
  ];
  const statusOptions: AdminSelectOption[] = [
    { value: "", label: t("filters.allStatuses") },
    { value: "active", label: t("accountActive"), tone: "green" },
    { value: "inactive", label: t("accountInactive"), tone: "red" },
  ];
  const candidateOptions: AdminSelectOption[] = [
    { value: "", label: t("filters.allCandidates") },
    ...candidateTypes.map((value) => ({ value, label: candidateLabel(value) ?? value })),
  ];
  const countryOptions: AdminSelectOption[] = [
    { value: "", label: t("filters.allCountries") },
    ...countries
      .map((code) => ({ value: code, label: displayCountryName(code, locale) }))
      .sort((a, b) => a.label.localeCompare(b.label, locale)),
  ];

  function candidateLabel(value: string | null | undefined) {
    return value === "school" || value === "private" ? tCandidate(value) : null;
  }
  const day = (value: string | null) => (value ? f.dateTime(new Date(value), { dateStyle: "medium" }) : "—");
  const href = (id: string) => `${basePath}/${id}`;
  const pageHref = (page: number) => `${basePath}${studentDirectoryQuery(filters, page)}`;
  const openRow = (event: MouseEvent<HTMLTableRowElement>, id: string) => {
    if ((event.target as HTMLElement).closest("a, button")) return;
    if (window.getSelection()?.toString()) return;
    router.push(href(id));
  };

  const accessBadge = (student: AdminStudentSummary) =>
    student.access.entitled ? (
      <span className={styles.accessCell}>
        <span className={cn(team.badge, team.badgeActive)}>{t("active")}</span>
        <span className={styles.accessPlan}>{student.access.planName ?? t("unknownPlan")}</span>
      </span>
    ) : (
      <span className={cn(team.badge, styles.badgeMuted)}>{t("effectiveInactive")}</span>
    );
  const statusBadge = (student: AdminStudentSummary) => (
    <span className={cn(team.badge, student.isActive ? team.badgeActive : team.badgeSuspended)}>
      {student.isActive ? t("accountActive") : t("accountInactive")}
    </span>
  );

  return (
    <div className={team.page}>
      <header className={team.head}>
        <div>
          <h1 className={team.title}>{t("title")}</h1>
          <p className={team.subtitle}>{t("subtitle")}</p>
        </div>
      </header>

      {notice ? (
        <p className={cn(team.status, team.statusOk)} role="status">
          {notice}
        </p>
      ) : null}

      <form method="get" action={basePath} className={cn(team.card, styles.toolbar)} role="search" aria-label={t("filters.label")}>
        <div className={styles.toolbarRow}>
          <div className={styles.searchField}>
            <label className={team.filterLabel} htmlFor="student-search">
              {t("searchLabel")}
            </label>
            <div className={content.searchWrap}>
              <Search aria-hidden="true" size={16} className={content.searchIcon} />
              <input
                id="student-search"
                name="q"
                type="search"
                defaultValue={filters.q}
                className={content.input}
                placeholder={t("searchPlaceholder")}
                maxLength={120}
              />
            </div>
          </div>
          {filtersAvailable ? (
            <>
              <div>
                <label id="student-access-label" className={team.filterLabel} htmlFor="student-access">
                  {t("access")}
                </label>
                <AdminSelectField id="student-access" labelId="student-access-label" name="access" defaultValue={filters.access === "all" ? "" : filters.access} options={accessOptions} />
              </div>
              <div>
                <label id="student-candidate-label" className={team.filterLabel} htmlFor="student-candidate">
                  {t("candidate")}
                </label>
                <AdminSelectField id="student-candidate" labelId="student-candidate-label" name="candidate" defaultValue={filters.candidate} options={candidateOptions} />
              </div>
              <div>
                <label id="student-country-label" className={team.filterLabel} htmlFor="student-country">
                  {t("country")}
                </label>
                <AdminSelectField
                  id="student-country"
                  labelId="student-country-label"
                  name="country"
                  defaultValue={filters.country}
                  options={countryOptions}
                  search={{ label: t("filters.findCountry"), noMatches: t("filters.noCountry") }}
                />
              </div>
              <div>
                <label id="student-status-label" className={team.filterLabel} htmlFor="student-status">
                  {t("account")}
                </label>
                <AdminSelectField id="student-status" labelId="student-status-label" name="status" defaultValue={filters.status === "all" ? "" : filters.status} options={statusOptions} />
              </div>
            </>
          ) : null}
          <div className={styles.toolbarActions}>
            <button className={team.primary} type="submit">
              {t("search")}
            </button>
            {filtered ? (
              <Link className={team.ghost} href={basePath}>
                {t("clear")}
              </Link>
            ) : null}
          </div>
        </div>
        {!filtersAvailable ? <p className={styles.resultMeta}>{t("filters.unavailable")}</p> : null}
      </form>

      {!directory ? (
        <p className={cn(team.status, team.statusError)} role="alert">
          {t("loadError")}
        </p>
      ) : directory.items.length === 0 ? (
        <section className={team.card}>
          <p className={team.empty}>{filtered ? t("empty") : t("emptyAll")}</p>
        </section>
      ) : (
        <>
          <p className={styles.resultMeta} aria-live="polite">
            {directory.pageCount > 1
              ? t("resultsRange", {
                  from: (directory.page - 1) * directory.limit + 1,
                  to: (directory.page - 1) * directory.limit + directory.items.length,
                  total: directory.total,
                })
              : t("results", { count: directory.total })}
          </p>
          <section className={cn(team.card, team.desktopOnly, styles.tableWrap)}>
            <table className={team.table}>
              <thead>
                <tr>
                  <th>{t("student")}</th>
                  <th>{t("candidate")}</th>
                  <th>{t("country")}</th>
                  <th>{t("access")}</th>
                  <th>{t("expiry")}</th>
                  <th>{t("account")}</th>
                  <th>{t("joined")}</th>
                  <th>
                    <span className="sr-only">{t("actionColumn")}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {directory.items.map((student) => (
                  <tr key={student.id} className={styles.row} onClick={(event) => openRow(event, student.id)}>
                    <td>
                      <div className={team.person}>
                        <StudentAvatar name={student.fullName} url={student.avatarUrl} />
                        <div className={team.personText}>
                          <p className={team.personName}>
                            <Link className={styles.nameLink} href={href(student.id)}>
                              {student.fullName}
                            </Link>
                          </p>
                          <p className={team.personEmail}>{student.email ?? "—"}</p>
                        </div>
                      </div>
                    </td>
                    <td className={styles.cellMuted}>{candidateLabel(student.candidateType) ?? "—"}</td>
                    <td className={styles.cellMuted}>{displayCountryName(student.countryCode, locale)}</td>
                    <td>{accessBadge(student)}</td>
                    <td className={styles.cellMuted}>
                      {student.access.entitled && student.access.expiresAt ? <time dateTime={student.access.expiresAt}>{day(student.access.expiresAt)}</time> : "—"}
                    </td>
                    <td>{statusBadge(student)}</td>
                    <td className={styles.cellMuted}>
                      <time dateTime={student.createdAt}>{day(student.createdAt)}</time>
                    </td>
                    <td>
                      <Link className={team.secondary} href={href(student.id)} aria-label={t("viewFor", { name: student.fullName })}>
                        {t("view")}
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
          <section className={cn(team.card, team.mobileOnly)}>
            <ul className={styles.mobileCards}>
              {directory.items.map((student) => (
                <li key={student.id}>
                  <Link className={styles.mobileCard} href={href(student.id)} aria-label={t("viewFor", { name: student.fullName })}>
                    <div className={team.person}>
                      <StudentAvatar name={student.fullName} url={student.avatarUrl} />
                      <div className={team.personText}>
                        <p className={team.personName}>{student.fullName}</p>
                        <p className={team.personEmail}>{student.email ?? "—"}</p>
                      </div>
                    </div>
                    <div className={styles.badgeRow}>
                      {accessBadge(student)}
                      {statusBadge(student)}
                    </div>
                    <dl className={styles.mobileFacts}>
                      <div>
                        <dt>{t("candidate")}</dt>
                        <dd>{candidateLabel(student.candidateType) ?? "—"}</dd>
                      </div>
                      <div>
                        <dt>{t("country")}</dt>
                        <dd>{displayCountryName(student.countryCode, locale)}</dd>
                      </div>
                      <div>
                        <dt>{t("expiry")}</dt>
                        <dd>{student.access.entitled ? day(student.access.expiresAt) : "—"}</dd>
                      </div>
                      <div>
                        <dt>{t("joined")}</dt>
                        <dd>{day(student.createdAt)}</dd>
                      </div>
                    </dl>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
          {directory.pageCount > 1 ? (
            <nav className={styles.pager} aria-label={t("pagination.label")}>
              {directory.page > 1 ? (
                <Link className={team.secondary} href={pageHref(directory.page - 1)} rel="prev">
                  <ChevronLeft aria-hidden="true" size={16} />
                  {t("pagination.previous")}
                </Link>
              ) : (
                <span className={cn(team.secondary, styles.pagerDisabled)} aria-disabled="true">
                  <ChevronLeft aria-hidden="true" size={16} />
                  {t("pagination.previous")}
                </span>
              )}
              <ol className={styles.pagerPages}>
                {studentPageWindow(directory.page, directory.pageCount).map((n, i) =>
                  n === null ? (
                    <li key={`gap-${i}`} className={styles.pagerGap} aria-hidden="true">
                      …
                    </li>
                  ) : (
                    <li key={n}>
                      <Link
                        className={cn(styles.pagerPage, n === directory.page && styles.pagerCurrent)}
                        href={pageHref(n)}
                        aria-current={n === directory.page ? "page" : undefined}
                        aria-label={t("pagination.page", { page: n, count: directory.pageCount })}
                      >
                        {n}
                      </Link>
                    </li>
                  ),
                )}
              </ol>
              <span className={styles.pagerStatus}>{t("pagination.status", { page: directory.page, count: directory.pageCount })}</span>
              {directory.page < directory.pageCount ? (
                <Link className={team.secondary} href={pageHref(directory.page + 1)} rel="next">
                  {t("pagination.next")}
                  <ChevronRight aria-hidden="true" size={16} />
                </Link>
              ) : (
                <span className={cn(team.secondary, styles.pagerDisabled)} aria-disabled="true">
                  {t("pagination.next")}
                  <ChevronRight aria-hidden="true" size={16} />
                </span>
              )}
            </nav>
          ) : null}
        </>
      )}
    </div>
  );
}
